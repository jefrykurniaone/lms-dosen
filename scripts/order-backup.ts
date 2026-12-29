import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { compareCounts, rowCounts, type RowCounts } from './compare-row-counts.ts';

type Table = { name: string; sql: string; parents: string[] };

const FOREIGN_KEY_VIOLATION = 787;
const OWNER_ONLY = 0o600;
const IN_MEMORY = ':memory:';
const LIST_SEPARATOR = ', ';
const DEFER_FOREIGN_KEYS = 'PRAGMA defer_foreign_keys=TRUE;';
const SEQUENCE_TABLE = 'sqlite_sequence';
const TABLES_SQL =
	"select name, sql from sqlite_schema where type = 'table' and name not glob 'sqlite_*' and name not glob '_cf_*' order by rowid";
const SCHEMA_SQL =
	"select type, name, tbl_name, sql from sqlite_schema where name not glob 'sqlite_stat*' order by type, name";
const USAGE = `Rewrites a D1 export so that it can be loaded: every table is filled after the tables it points at.

  node scripts/order-backup.ts <from> <to>

  <from>  The backup file. It is only read.
  <to>    The new file. It must not exist yet.`;

function quoted(name: string): string {
	return `"${name.replaceAll('"', '""')}"`;
}

function query(database: DatabaseSync, sql: string, ...values: string[]): unknown[][] {
	const statement = database.prepare(sql);
	statement.setReturnArrays(true);
	statement.setReadBigInts(true);
	return statement.all(...values) as unknown as unknown[][];
}

function errorText(error: unknown): string {
	if (!(error instanceof Error)) return String(error);
	return 'errstr' in error ? `SQLite: ${String(error.errstr)}` : error.message;
}

function readDump(path: string): string {
	const bytes = readFileSync(path);
	if (bytes.includes(0)) throw new Error(`${path} holds a NUL byte, so it is damaged`);
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch (error) {
		throw new Error(`${path} is not UTF-8 text, so it is damaged`, { cause: error });
	}
}

function loadDump(dump: string): DatabaseSync {
	const database = new DatabaseSync(IN_MEMORY, { enableForeignKeyConstraints: false });
	try {
		database.exec(dump);
	} catch (error) {
		const reason = errorText(error);
		throw new Error(`The file cannot be loaded (${reason}). It is incomplete or not a backup.`, {
			cause: error
		});
	}
	return database;
}

function tablesOf(database: DatabaseSync): Table[] {
	const parentsSql = 'select "table" from pragma_foreign_key_list(?)';
	return query(database, TABLES_SQL).map(([name, sql]) => ({
		name: String(name),
		sql: String(sql),
		parents: query(database, parentsSql, String(name)).map(([parent]) =>
			String(parent).toLowerCase()
		)
	}));
}

function parentsFirst(tables: Table[]): Table[] {
	const known = new Set(tables.map(({ name }) => name.toLowerCase()));
	const placed = new Set<string>();
	const isReady = ({ name, parents }: Table) =>
		parents.every(
			(parent) => parent === name.toLowerCase() || placed.has(parent) || !known.has(parent)
		);
	const ordered: Table[] = [];
	let waiting = tables;
	while (waiting.length > 0) {
		const next = waiting.find(isReady);
		if (!next) {
			const names = waiting.map(({ name }) => name).join(LIST_SEPARATOR);
			throw new Error(`Cannot order these tables, their foreign keys form a circle: ${names}`);
		}
		ordered.push(next);
		placed.add(next.name.toLowerCase());
		waiting = waiting.filter((table) => table !== next);
	}
	return ordered;
}

function schemaStatements(database: DatabaseSync, where: string, ...values: string[]): string[] {
	const sql = `select sql from sqlite_schema where ${where} and sql is not null order by rowid`;
	return query(database, sql, ...values).map(([statement]) => `${String(statement)};`);
}

function insertStatements(database: DatabaseSync, table: string): string[] {
	const columnsSql = 'select name from pragma_table_xinfo(?) where hidden = 0';
	const columns = query(database, columnsSql, table).map(([column]) => quoted(String(column)));
	const literals = columns.map((column) => `quote(${column})`).join(LIST_SEPARATOR);
	const into = `INSERT INTO ${quoted(table)} (${columns.join(',')})`;
	return query(database, `select ${literals} from ${quoted(table)}`).map(
		(row) => `${into} VALUES(${row.join(',')});`
	);
}

function isInserted(database: DatabaseSync, insert: string): boolean {
	try {
		database.exec(insert);
		return true;
	} catch (error) {
		const code = (error as { errcode?: number }).errcode;
		if (code === FOREIGN_KEY_VIOLATION) return false;
		throw error;
	}
}

function insertParentsFirst(target: DatabaseSync, table: string, inserts: string[]): string[] {
	const added: string[] = [];
	let waiting = inserts;
	while (waiting.length > 0) {
		const refused: string[] = [];
		for (const insert of waiting) (isInserted(target, insert) ? added : refused).push(insert);
		if (refused.length === waiting.length) {
			throw new Error(
				`${refused.length} rows of table ${table} cannot be inserted with foreign keys on: ` +
					'their parent rows are missing, or they point at each other'
			);
		}
		waiting = refused;
	}
	return added;
}

function sequenceStatements(database: DatabaseSync): string[] {
	const found = query(database, 'select 1 from sqlite_schema where name = ?', SEQUENCE_TABLE);
	if (found.length === 0) return [];
	const counters = query(database, `select quote(name), quote(seq) from ${SEQUENCE_TABLE}`);
	const inserts = counters.map(
		([name, seq]) =>
			`INSERT INTO "${SEQUENCE_TABLE}" ("name","seq") VALUES(${String(name)},${String(seq)});`
	);
	return [`DELETE FROM ${SEQUENCE_TABLE};`, ...inserts];
}

function orderedStatements(source: DatabaseSync): string[] {
	const tables = tablesOf(source);
	if (tables.length === 0) throw new Error('The file holds no tables, so it is not a backup');
	const target = new DatabaseSync(IN_MEMORY);
	const statements = [DEFER_FOREIGN_KEYS];
	const add = (statement: string) => {
		target.exec(statement);
		statements.push(statement);
	};
	for (const { name, sql } of parentsFirst(tables)) {
		add(`${sql};`);
		schemaStatements(source, "type = 'index' and tbl_name = ?", name).forEach(add);
		statements.push(...insertParentsFirst(target, name, insertStatements(source, name)));
	}
	sequenceStatements(source).forEach(add);
	schemaStatements(source, "type = 'view'").forEach(add);
	schemaStatements(source, "type = 'trigger'").forEach(add);
	return statements;
}

function sortedRows(database: DatabaseSync, table: string): unknown[][] {
	const widthSql = 'select count(*) from pragma_table_xinfo(?) where hidden <> 1';
	const [[width] = []] = query(database, widthSql, table);
	const order = Array.from({ length: Number(width) }, (_, index) => `${index + 1} collate binary`);
	return query(database, `select * from ${quoted(table)} order by ${order.join(LIST_SEPARATOR)}`);
}

function counts(database: DatabaseSync): RowCounts {
	return rowCounts((sql) => query(database, sql));
}

function differences(source: DatabaseSync, ordered: DatabaseSync): string[] {
	const found = compareCounts(counts(source), counts(ordered))
		.filter((comparison) => comparison.source !== comparison.restored)
		.map(({ table }) => `row count of ${table}`);
	if (!isDeepStrictEqual(query(source, SCHEMA_SQL), query(ordered, SCHEMA_SQL))) {
		found.push('tables, indexes, views or triggers');
	}
	const names = tablesOf(source).map(({ name }) => name);
	if (sequenceStatements(source).length > 0) names.push(SEQUENCE_TABLE);
	for (const name of names) {
		if (isDeepStrictEqual(sortedRows(source, name), sortedRows(ordered, name))) continue;
		found.push(`rows of ${name}`);
	}
	if (query(ordered, 'pragma foreign_key_check').length > 0) found.push('foreign key check');
	return found;
}

function orderBackup(from: string, to: string): string {
	const source = loadDump(readDump(from));
	const text = `${orderedStatements(source).join('\n')}\n`;
	const ordered = new DatabaseSync(IN_MEMORY);
	ordered.exec(text);
	const found = differences(source, ordered);
	if (found.length > 0) {
		throw new Error(
			`Nothing was written, the new file would differ in: ${found.join(LIST_SEPARATOR)}`
		);
	}
	writeFileSync(to, text, { mode: OWNER_ONLY, flag: 'wx' });
	const perTable = counts(source);
	const rows = [...perTable.values()].reduce((sum, count) => sum + count, 0);
	const [[indexes] = []] = query(
		source,
		"select count(*) from sqlite_schema where type = 'index' and sql is not null"
	);
	return `Wrote ${to}: ${perTable.size} tables, ${rows} rows and ${String(indexes)} indexes, checked against ${from}.`;
}

function main(argv: string[]): void {
	const [from, to, ...rest] = argv;
	if (!from || !to || rest.length > 0) throw new Error(USAGE);
	try {
		console.log(orderBackup(from, to));
	} catch (error) {
		throw new Error(`Could not order ${from}: ${errorText(error)}`, { cause: error });
	}
}

if (import.meta.main) {
	try {
		main(process.argv.slice(2));
	} catch (error) {
		console.error(errorText(error));
		process.exitCode = 1;
	}
}
