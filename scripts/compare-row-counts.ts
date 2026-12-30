import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export type Query = (sql: string) => unknown[][];
export type RowCounts = Map<string, number>;
export type Comparison = { table: string; source?: number; restored?: number };

type Database = { databaseId: string; isLocal: boolean; persistTo?: string };

const CF = fileURLToPath(new URL('../node_modules/.bin/cf', import.meta.url));
const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATABASE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const TABLE_NAMES_SQL =
	"select name from sqlite_schema where type = 'table' and name not glob 'sqlite_*' and name not glob '_cf_*' order by name";
const COUNT_COLUMN_WIDTH = 10;
const USAGE = `Counts the rows of every table in two D1 databases and compares them. It only reads.

  Real databases, run by the owner of the Cloudflare account:
    node scripts/compare-row-counts.ts --remote --source <uuid> --restored <uuid>

  Local databases:
    node scripts/compare-row-counts.ts --local --source <uuid> --restored <uuid>

  --persist-to <dir>  With --local: the folder of the local databases`;

export class UsageError extends Error {}

function cfQuery({ databaseId, isLocal, persistTo }: Database): Query {
	const persist = persistTo ? ['--persist-to', persistTo] : [];
	const local = isLocal ? ['--local', ...persist] : [];
	return (sql) => {
		const cfArguments = ['d1', 'raw', databaseId, ...local, '--sql', sql];
		const output = execFileSync(CF, cfArguments, {
			cwd: PROJECT_ROOT,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'inherit']
		});
		const [answer] = JSON.parse(output) as { results: { rows: unknown[][] } }[];
		if (!answer) throw new Error(`cf gave no result for database ${databaseId}`);
		return answer.results.rows;
	};
}

export function rowCounts(query: Query): RowCounts {
	const tables = query(TABLE_NAMES_SQL).map(([name]) => String(name));
	if (tables.length === 0) return new Map();
	const columns = tables.map((table) => `(select count(*) from "${table.replaceAll('"', '""')}")`);
	const [counts = []] = query(`select ${columns.join(', ')}`);
	return new Map(tables.map((table, index) => [table, Number(counts[index])]));
}

export function compareCounts(source: RowCounts, restored: RowCounts): Comparison[] {
	const tables = [...new Set([...source.keys(), ...restored.keys()])].sort((a, b) =>
		a.localeCompare(b)
	);
	return tables.map((table) => ({
		table,
		source: source.get(table),
		restored: restored.get(table)
	}));
}

export function isSameData(comparisons: Comparison[]): boolean {
	return comparisons.length > 0 && comparisons.every(({ source, restored }) => source === restored);
}

function report(comparisons: Comparison[]): string {
	const width = Math.max('table'.length, ...comparisons.map(({ table }) => table.length));
	const line = (table: string, source: string, restored: string) =>
		`${table.padEnd(width)}${source.padStart(COUNT_COLUMN_WIDTH)}${restored.padStart(COUNT_COLUMN_WIDTH)}`;
	const rows = comparisons.map(({ table, source, restored }) => {
		const note = source === restored ? '' : '  differs';
		return `${line(table, String(source ?? 'missing'), String(restored ?? 'missing'))}${note}`;
	});
	return [line('table', 'source', 'restored'), ...rows].join('\n');
}

function readArguments(argv: string[]) {
	try {
		return parseArgs({
			args: argv,
			options: {
				local: { type: 'boolean' },
				remote: { type: 'boolean' },
				source: { type: 'string' },
				restored: { type: 'string' },
				'persist-to': { type: 'string' }
			}
		}).values;
	} catch (error) {
		throw new UsageError(error instanceof Error ? error.message : String(error), { cause: error });
	}
}

function databasesFrom(argv: string[]): [Database, Database] {
	const {
		local,
		remote,
		source = '',
		restored = '',
		'persist-to': persistTo
	} = readArguments(argv);
	if (Boolean(local) === Boolean(remote)) throw new UsageError('Choose: --local or --remote');
	if (persistTo && !local) throw new UsageError('--persist-to belongs to --local');
	if (!DATABASE_ID.test(source) || !DATABASE_ID.test(restored)) {
		throw new UsageError('--source and --restored must be the UUIDs of two D1 databases');
	}
	if (source === restored) throw new UsageError('--source and --restored are the same database');
	const database = (databaseId: string) => ({ databaseId, isLocal: Boolean(local), persistTo });
	return [database(source), database(restored)];
}

function main(argv: string[]): void {
	const [source, restored] = databasesFrom(argv);
	const comparisons = compareCounts(rowCounts(cfQuery(source)), rowCounts(cfQuery(restored)));
	console.log(report(comparisons));
	if (isSameData(comparisons)) {
		console.log(`All ${comparisons.length} tables have the same number of rows.`);
		return;
	}
	console.log('The two databases do NOT have the same rows.');
	process.exitCode = 1;
}

if (import.meta.main) {
	try {
		main(process.argv.slice(2));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(error instanceof UsageError ? `${message}\n\n${USAGE}` : message);
		process.exitCode = 1;
	}
}
