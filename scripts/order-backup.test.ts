import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('order-backup.ts', import.meta.url));
const SECRET = 'invented-password-hash';

const DUMP = `PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT);
INSERT INTO "d1_migrations" ("id","name") VALUES(1,'0000_auth.sql');
CREATE TABLE \`accounts\` (\`id\` text PRIMARY KEY NOT NULL, \`user_id\` text NOT NULL REFERENCES \`users\`(\`id\`), \`password\` text);
INSERT INTO "accounts" ("id","user_id","password") VALUES('account-1','user-1','${SECRET}');
CREATE TABLE \`badges\` (\`id\` integer PRIMARY KEY, \`user_email\` text REFERENCES \`users\`(\`email\`));
INSERT INTO "badges" ("id","user_email") VALUES(1,'lecturer@example.test');
CREATE TABLE \`folders\` (\`id\` integer PRIMARY KEY, \`parent_id\` integer REFERENCES \`folders\`(\`id\`));
INSERT INTO "folders" ("id","parent_id") VALUES(1,2);
INSERT INTO "folders" ("id","parent_id") VALUES(2,3);
INSERT INTO "folders" ("id","parent_id") VALUES(3,NULL);
INSERT INTO "folders" ("id","parent_id") VALUES(4,4);
CREATE TABLE \`users\` (\`id\` text PRIMARY KEY NOT NULL, \`name\` text, \`email\` text);
INSERT INTO "users" ("id","name","email") VALUES('user-1','Dosen O''Contoh','lecturer@example.test');
CREATE TABLE \`notes\` (\`id\` integer PRIMARY KEY, \`body\` text, \`data\` blob, \`score\` real, \`big\` integer);
INSERT INTO "notes" ("id","body","data","score","big") VALUES(1,replace(replace('one; -- two\\r\\nit''s','\\r',char(13)),'\\n',char(10)),X'00ff10',0.30000000000000004,9223372036854775807);
INSERT INTO "notes" ("id","body","data","score","big") VALUES(2,'',X'',9e999,-9007199254740993);
INSERT INTO "notes" ("id","body","data","score","big") VALUES(3,NULL,NULL,2.0,NULL);
CREATE TABLE \`labels\` (\`name\` text, \`loud\` text GENERATED ALWAYS AS (upper(name)) STORED, \`size\` integer GENERATED ALWAYS AS (length(name)) VIRTUAL);
INSERT INTO "labels" ("name") VALUES('draft');
CREATE TABLE \`audit\` (\`note_id\` integer);
INSERT INTO "audit" ("note_id") VALUES(1);
DELETE FROM sqlite_sequence;
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('d1_migrations',7);
CREATE INDEX \`accounts_user_idx\` ON \`accounts\` (\`user_id\`);
CREATE UNIQUE INDEX \`users_email_unique\` ON \`users\` (\`email\`);
CREATE UNIQUE INDEX \`users_named_unique\` ON \`users\` (\`name\`) WHERE \`name\` IS NOT NULL;
CREATE TRIGGER \`notes_audit\` AFTER INSERT ON \`notes\` BEGIN INSERT INTO \`audit\` VALUES(new.id); END;
CREATE VIEW \`lecturers\` AS SELECT \`name\` FROM \`users\`;
`;

let folder = '';

beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'order-backup-'));
});

afterEach(() => rmSync(folder, { recursive: true }));

function run(...argumentsList: string[]) {
	return spawnSync(process.execPath, [SCRIPT, ...argumentsList], { encoding: 'utf8' });
}

function order(dump: string | Buffer) {
	const from = join(folder, 'backup.sql');
	const to = join(folder, 'ordered.sql');
	writeFileSync(from, dump);
	return { ...run(from, to), from, to };
}

function load(dump: string, enableForeignKeyConstraints = true): DatabaseSync {
	const database = new DatabaseSync(':memory:', { enableForeignKeyConstraints });
	database.exec(dump);
	return database;
}

function read(database: DatabaseSync, sql: string) {
	const statement = database.prepare(sql);
	statement.setReadBigInts(true);
	return statement.all();
}

function everything(database: DatabaseSync) {
	const schema = read(database, 'select type, name, sql from sqlite_schema order by type, name');
	const tables = read(database, "select name from sqlite_schema where type = 'table'");
	const rows = tables
		.map(({ name }) => String(name))
		.sort()
		.map((name) => [name, read(database, `select * from "${name}" order by 1`)]);
	return { schema, rows };
}

function orderedDatabase(dump: string): DatabaseSync {
	const { status, stderr, to } = order(dump);
	expect(stderr).toBe('');
	expect(status).toBe(0);
	return load(readFileSync(to, 'utf8'));
}

describe('a dump in the shape D1 writes', () => {
	it('cannot be loaded as it is, because a child is filled before its parent', () => {
		expect(() => load(DUMP)).toThrow('no such table: main.users');
	});

	it('loads with foreign keys on once ordered, with every row, index, view and trigger', () => {
		expect(everything(orderedDatabase(DUMP))).toEqual(everything(load(DUMP, false)));
	});

	it('writes a new file only its owner can read, and says what is in it', () => {
		const { status, stdout, to } = order(DUMP);

		expect(status).toBe(0);
		expect(statSync(to).mode & 0o777).toBe(0o600);
		expect(readFileSync(to, 'utf8').startsWith('PRAGMA defer_foreign_keys=TRUE;\n')).toBe(true);
		expect(stdout).toContain('8 tables, 13 rows and 3 indexes');
		expect(stdout).not.toContain(SECRET);
	});

	it('keeps the AUTOINCREMENT counter', () => {
		const database = orderedDatabase(DUMP);

		database.exec("insert into d1_migrations (name) values ('next')");

		expect(read(database, 'select max(id) as id from d1_migrations')).toEqual([{ id: 8n }]);
	});

	it('leaves out the query planner statistics, which are not data', () => {
		const statistics = `ANALYZE sqlite_schema;
INSERT INTO "sqlite_stat1" ("tbl","idx","stat") VALUES('accounts','accounts_user_idx','1 1');
`;

		expect(read(orderedDatabase(`${DUMP}${statistics}`), 'select name from users')).toHaveLength(1);
	});

	it('loads into a transaction too', () => {
		const { to } = order(DUMP);

		expect(() => load(`BEGIN;\n${readFileSync(to, 'utf8')}COMMIT;`)).not.toThrow();
	});
});

const CIRCLE = `CREATE TABLE first (id integer PRIMARY KEY, other integer REFERENCES second(id));
CREATE TABLE second (id integer PRIMARY KEY, other integer REFERENCES first(id));
`;
const ORPHAN = `CREATE TABLE users (id text PRIMARY KEY);
CREATE TABLE sessions (token text, user_id text REFERENCES users(id));
INSERT INTO sessions VALUES('${SECRET}', 'nobody');
`;
const SHORTENED = `CREATE TABLE users (name text);
INSERT INTO users VALUES(cast(X'610062' AS text));
`;

describe('a file it cannot order', () => {
	it.each([
		['tables that point at each other', CIRCLE, 'circle: first, second'],
		['a row without its parent', ORPHAN, '1 rows of table sessions'],
		['an empty file', '', 'no tables'],
		['a file cut off inside a value', DUMP.slice(0, DUMP.indexOf(SECRET) + 6), 'SQLite'],
		['an error answer instead of SQL', `{"errors":"${SECRET}"}`, 'SQLite'],
		['a NUL byte', `${DUMP}\0`, 'NUL byte'],
		['bytes that are not text', Buffer.from([0x50, 0xff, 0xfe]), 'UTF-8'],
		['text the new file would shorten', SHORTENED, 'rows of users']
	])('stops at %s and writes nothing', (_case, dump, message) => {
		const { status, stderr, stdout, to } = order(dump);

		expect(stderr).toContain(`Could not order ${join(folder, 'backup.sql')}`);
		expect(stderr).toContain(message);
		expect(stderr + stdout).not.toContain(SECRET.slice(0, 6));
		expect(status).toBe(1);
		expect(existsSync(to)).toBe(false);
	});

	it('never writes over a file that exists', () => {
		const { from } = order(DUMP);

		const { status, stderr } = run(from, from);

		expect(stderr).toContain('EEXIST');
		expect(status).toBe(1);
		expect(readFileSync(from, 'utf8')).toBe(DUMP);
	});

	it.each([[[]], [['only-one.sql']], [['one.sql', 'two.sql', 'three.sql']]])(
		'explains how to run it when given %j',
		(argumentsList) => {
			const { status, stderr } = run(...argumentsList);

			expect(stderr).toContain('node scripts/order-backup.ts <from> <to>');
			expect(status).toBe(1);
		}
	);
});
