import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkFiles, commandRunner, type Cf } from './check-files.ts';

const SCRIPT = fileURLToPath(new URL('check-files.ts', import.meta.url));
const MIGRATIONS = new URL('../drizzle/', import.meta.url);
const DATABASE_ID = '11111111-1111-4111-8111-111111111111';
const BUCKET = 'lms-dosen-files-uji';
const FILE_NAME = 'Logika pertemuan.pdf';
const PAGE = 2;
const SIZE = 100;

let database: DatabaseSync;
let objects: Map<string, number>;
let calls: string[][];
let lines: string[];

beforeEach(() => {
	database = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
	for (const name of readdirSync(MIGRATIONS)
		.filter((file) => file.endsWith('.sql'))
		.sort()) {
		database.exec(readFileSync(new URL(name, MIGRATIONS), 'utf8'));
	}
	objects = new Map();
	calls = [];
	lines = [];
});

function addRow(id: string, state = 'attached', sizeBytes = SIZE): void {
	database
		.prepare("insert into files values (?, ?, 'pdf', ?, ?, 'user-1', 0)")
		.run(id, FILE_NAME, sizeBytes, state);
}

function addFile(id: string, state = 'attached', sizeBytes = SIZE): void {
	addRow(id, state, sizeBytes);
	objects.set(id, sizeBytes);
}

function listed(argumentsList: string[]): string {
	const after = argumentsList.find((value) => value.startsWith('--start-after='))?.split('=')[1];
	const keys = [...objects.keys()].sort().filter((key) => after === undefined || key > after);
	return JSON.stringify(keys.slice(0, PAGE).map((key) => ({ key, size: objects.get(key) })));
}

function queried(sql: string): string {
	const statement = database.prepare(sql);
	statement.setReturnArrays(true);
	const rows = statement.all().slice(0, PAGE);
	return JSON.stringify([{ success: true, results: { rows } }]);
}

const cloudflare: Cf = (argumentsList) => {
	calls.push(argumentsList);
	const [service, , action] = argumentsList;
	if (service === 'd1') return queried(String(argumentsList.at(-1)));
	if (action === 'list') return listed(argumentsList);
	objects.delete(String(argumentsList[3]));
	return '';
};

function check(shouldDeleteOrphans = false, cf = cloudflare): boolean {
	const options = { databaseId: DATABASE_ID, bucket: BUCKET, shouldDeleteOrphans };
	return checkFiles(cf, options, (line) => lines.push(line));
}

function deletedKeys(): string[] {
	return calls.filter(([, , action]) => action === 'delete').map((call) => String(call[3]));
}

function addFindings(): void {
	for (const id of ['material-file', 'attachment-file', 'submitted-file', 'unused-file']) {
		addRow(id);
	}
	database.exec(`
		insert into materials values ('material-1', 'section-1', 'Logika', 1, 'material-file', 0, 0);
		insert into assignment_attachments values ('assignment-1', 0, 'attachment-file');
		insert into submission_items values ('submission-1', 0, 'submitted-file', null);
	`);
	addFile('kept-file');
	addRow('shrunk-file');
	objects.set('shrunk-file', SIZE - 10);
	objects.set('orphan-1', 7);
	objects.set('orphan-2', 5);
}

describe('the findings', () => {
	it('names each missing file and where it is used, the orphans and the different size', () => {
		addFindings();

		expect(check()).toBe(false);
		expect(lines).toEqual([
			'Objects in the bucket: 4. Rows in the database: 6.',
			'Rows without an object that are normal: reserved 0, stored 0, deleting 0.',
			'Missing files: 4',
			'  file attachment-file: attachment of assignment assignment-1',
			'  file material-file: material material-1',
			'  file submitted-file: submission submission-1',
			'  file unused-file: not used anywhere',
			'Objects without a row: 2, 12 bytes in total',
			'Files with a different size: 1',
			'  file shrunk-file: 100 bytes in the database, 90 bytes in the bucket'
		]);
		expect(lines.join('\n')).not.toContain('Logika');
	});

	it.each([
		['missing file', () => addRow('gone')],
		['object without a row', () => objects.set('stray', 1)],
		['different size', () => (addRow('file-a'), objects.set('file-a', 1))]
	])('is not clean with only a %s', (_finding, arrange) => {
		arrange();

		expect(check()).toBe(false);
	});

	it('only counts the rows that may have no object', () => {
		addFile('file-a');
		addRow('file-b', 'reserved');
		addRow('file-c', 'stored');
		addRow('file-d', 'deleting');
		addRow('file-e', 'deleting');

		expect(check()).toBe(true);
		expect(lines).toContain(
			'Rows without an object that are normal: reserved 1, stored 1, deleting 2.'
		);
		expect(lines).toContain('Missing files: 0');
	});

	it('reads every page of objects and of rows before it compares', () => {
		for (const id of ['file-a', 'file-b', 'file-c', 'file-d', 'file-e']) addFile(id);

		expect(check(true)).toBe(true);
		expect(lines[0]).toBe('Objects in the bucket: 5. Rows in the database: 5.');
		expect(deletedKeys()).toEqual([]);
	});

	it('lists the objects before it reads the rows, so a new upload is not an orphan', () => {
		addFile('file-a');

		check();

		const services = calls.map(([service]) => service);
		expect(services).toEqual(['r2', 'r2', 'd1', 'd1']);
	});
});

describe('deleting', () => {
	it('changes nothing without --delete-orphans', () => {
		addFindings();

		check();

		expect(calls.every(([, , action]) => action !== 'delete')).toBe(true);
		const statements = calls.filter(([service]) => service === 'd1').map((call) => call.at(-1));
		expect(statements.every((sql) => sql?.startsWith('select '))).toBe(true);
		expect(objects.size).toBe(4);
	});

	it('deletes only the objects without a row, after it printed how many', () => {
		addFindings();
		addFile('unfinished-file', 'reserved');
		addFile('released-file', 'deleting');
		let linesAtFirstDelete: string[] = [];
		const watched: Cf = (argumentsList) => {
			if (argumentsList[2] === 'delete' && linesAtFirstDelete.length === 0) {
				linesAtFirstDelete = [...lines];
			}
			return cloudflare(argumentsList);
		};

		expect(check(true, watched)).toBe(false);
		expect(deletedKeys()).toEqual(['orphan-1', 'orphan-2']);
		expect(linesAtFirstDelete).toContain('Objects without a row: 2, 12 bytes in total');
		expect(calls.at(-1)).toEqual(
			expect.arrayContaining(['r2', 'objects', 'delete', '--bucket-name', BUCKET, '--force'])
		);
	});

	it.each([
		['the database has no rows', () => undefined],
		['the database belongs to another bucket', () => addRow('file-of-elsewhere')]
	])('deletes nothing when %s', (_case, arrange) => {
		arrange();
		objects.set('orphan-1', 1);
		objects.set('orphan-2', 1);

		expect(() => check(true)).toThrow('Nothing was deleted');
		expect(deletedKeys()).toEqual([]);
		expect(lines).toContain('Objects without a row: 2, 2 bytes in total');
	});
});

function answering(service: string, call: number, answer: () => string): Cf {
	let seen = 0;
	return (argumentsList) => {
		if (argumentsList[0] !== service) return cloudflare(argumentsList);
		seen += 1;
		if (seen !== call) return cloudflare(argumentsList);
		calls.push(argumentsList);
		return answer();
	};
}

function failed(): string {
	throw new Error('cf r2 objects failed');
}

const row = (...values: unknown[]) =>
	JSON.stringify([{ success: true, results: { rows: [values] } }]);

describe('an answer it cannot trust', () => {
	beforeEach(() => {
		for (const id of ['file-a', 'file-b', 'file-c']) addFile(id);
		objects.set('orphan-1', 1);
	});

	it.each([
		['r2', 'a failure', failed],
		['r2', 'text that is not JSON', () => 'Loading'],
		['r2', 'an answer that is not a list', () => '{"result":[]}'],
		['r2', 'an object without a size', () => '[{"key":"file-z"}]'],
		['r2', 'an object without a key', () => '[{"size":1}]'],
		['r2', 'the first page again', () => '[{"key":"file-a","size":100}]'],
		['d1', 'a failure', failed],
		['d1', 'text that is not JSON', () => ''],
		['d1', 'an empty list of answers', () => '[]'],
		['d1', 'a query that did not succeed', () => '[{"success":false,"results":{"rows":[]}}]'],
		['d1', 'an answer without rows', () => '[{"success":true,"results":{}}]'],
		['d1', 'a row with a column too few', () => row('file-z', 'stored', 1, null, null)],
		['d1', 'an unknown state', () => row('file-z', 'lost', 1, null, null, null)],
		['d1', 'a row without a size', () => row('file-z', 'stored', null, null, null, null)],
		['d1', 'the first rows again', () => row('file-a', 'stored', 1, null, null, null)]
	])('from %s, %s halfway, deletes nothing', (service, _case, answer) => {
		expect(() => check(true, answering(service, 2, answer))).toThrow();
		expect(deletedKeys()).toEqual([]);
		expect(lines).toEqual([]);
	});

	it('never shows what the answer held', () => {
		const cf = answering('d1', 1, () => `${FILE_NAME} is not JSON`);

		expect(() => check(true, cf)).toThrow(/^cf gave an answer that is not JSON$/);
	});
});

describe('running cf', () => {
	const run = commandRunner(process.execPath);

	it('takes an answer larger than the default limit of Node', () => {
		const answer = run(['-e', "process.stdout.write('x'.repeat(3000000))"]);

		expect(answer).toHaveLength(3000000);
	});

	it('leaves the arguments after the command out of the message of a failure', () => {
		const argumentsList = ['-e', 'process.exit(1)', FILE_NAME];

		expect(() => run(argumentsList)).toThrow(
			/^cf -e process.exit\(1\) failed, so the script stopped$/
		);
	});
});

const VALID = ['--remote', '--database-id', DATABASE_ID, '--bucket', BUCKET];

describe('the command line', () => {
	it.each([
		['without --remote', VALID.slice(1), '--remote'],
		['without a database', ['--remote', '--bucket', BUCKET], '--database-id'],
		['without a bucket', VALID.slice(0, 3), '--bucket'],
		[
			'with a bucket name that is an option',
			[...VALID.slice(0, 3), '--bucket=--force'],
			'--bucket'
		],
		['with an unknown option', [...VALID, '--delete'], '--delete']
	])('explains itself %s', (_case, argumentsList, message) => {
		const { status, stderr } = spawnSync(process.execPath, [SCRIPT, ...argumentsList], {
			encoding: 'utf8'
		});

		expect(stderr).toContain(message);
		expect(stderr).toContain('node scripts/check-files.ts --remote');
		expect(status).toBe(1);
	});
});
