import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { FileState } from '../src/lib/server/db/coursework-schema.ts';
import { UsageError } from './compare-row-counts.ts';

export type Cf = (argumentsList: string[]) => string;
export type Options = { databaseId: string; bucket: string; shouldDeleteOrphans: boolean };

type Print = (line: string) => void;
type StoredObject = { key: string; size: number };
type FileRow = { id: string; state: FileState; sizeBytes: number; use: string };
type Comparison = ReturnType<typeof compare>;
type D1Answer = { success?: boolean; results?: { rows?: unknown } } | undefined;

const CF = fileURLToPath(new URL('../node_modules/.bin/cf', import.meta.url));
const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATABASE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const FILE_ID = /^[\w-]+$/;
const OBJECTS_PER_PAGE = 1000;
const ROWS_PER_PAGE = 500;
const MAXIMUM_OUTPUT_BYTES = 64 * 1024 * 1024;
const COMMAND_WORDS = 2;
const PENDING_STATES = ['reserved', 'stored', 'deleting'] as const;
const FILE_STATES: readonly string[] = [...PENDING_STATES, 'attached'] satisfies FileState[];
const USES = ['material', 'attachment of assignment', 'submission'];
const ROW_WIDTH = 3 + USES.length;
const INCOMPLETE_OBJECTS = 'cf gave an incomplete list of objects';
const INCOMPLETE_ROWS = 'cf gave an incomplete answer for the database';
const WRONG_PLACE =
	'Nothing was deleted: not one object in the bucket has a row in this database, ' +
	'so the database or the bucket is probably the wrong one.';
const USAGE = `Compares the files in the R2 bucket with their rows in the D1 database.

  node scripts/check-files.ts --remote --database-id <uuid> --bucket <name>

  --delete-orphans  Also delete the objects that have no row. Without it the script only reads.

It ends with exit code 0 only when it finds no missing file, no object without a row
and no different size.`;

export function commandRunner(executable: string): Cf {
	return (argumentsList) => {
		try {
			return execFileSync(executable, argumentsList, {
				cwd: PROJECT_ROOT,
				encoding: 'utf8',
				maxBuffer: MAXIMUM_OUTPUT_BYTES,
				stdio: ['ignore', 'pipe', 'inherit']
			});
		} catch (error) {
			const command = argumentsList.slice(0, COMMAND_WORDS).join(' ');
			throw new Error(`cf ${command} failed, so the script stopped`, { cause: error });
		}
	};
}

function parsed(output: string): unknown {
	try {
		return JSON.parse(output) as unknown;
	} catch (error) {
		throw new Error('cf gave an answer that is not JSON', { cause: error });
	}
}

function storedObject(entry: unknown): StoredObject {
	const { key, size } = (entry ?? {}) as Partial<StoredObject>;
	if (typeof key !== 'string' || key === '') throw new Error(INCOMPLETE_OBJECTS);
	if (!Number.isSafeInteger(size) || Number(size) < 0) throw new Error(INCOMPLETE_OBJECTS);
	return { key, size: Number(size) };
}

function objectPage(cf: Cf, bucket: string, after: string[]): StoredObject[] {
	const list = ['r2', 'objects', 'list', '--bucket-name', bucket];
	const paging = ['--per-page', String(OBJECTS_PER_PAGE), ...after, '--quiet'];
	const answer = parsed(cf([...list, ...paging]));
	if (!Array.isArray(answer)) throw new Error(INCOMPLETE_OBJECTS);
	return answer.map(storedObject);
}

function readObjects(cf: Cf, bucket: string): StoredObject[] {
	const sizes = new Map<string, number>();
	let after: string[] = [];
	for (;;) {
		const page = objectPage(cf, bucket, after);
		if (page.length === 0) return [...sizes].map(([key, size]) => ({ key, size }));
		for (const { key, size } of page) {
			if (sizes.has(key)) throw new Error('cf listed an object twice, so the list is not reliable');
			sizes.set(key, size);
			after = [`--start-after=${key}`];
		}
	}
}

function useOf(ids: unknown[]): string {
	const position = ids.findIndex((id) => id !== null);
	if (position < 0) return 'not used anywhere';
	return `${USES[position]} ${String(ids[position])}`;
}

function fileRow(row: unknown): FileRow {
	if (!Array.isArray(row) || row.length !== ROW_WIDTH) throw new Error(INCOMPLETE_ROWS);
	const [id, state, sizeBytes, ...uses] = row as unknown[];
	if (typeof id !== 'string' || !FILE_ID.test(id)) throw new Error(INCOMPLETE_ROWS);
	if (!FILE_STATES.includes(state as string)) throw new Error(INCOMPLETE_ROWS);
	if (!Number.isSafeInteger(sizeBytes) || Number(sizeBytes) <= 0) throw new Error(INCOMPLETE_ROWS);
	return { id, state: state as FileState, sizeBytes: Number(sizeBytes), use: useOf(uses) };
}

function rowsSql(afterId: string): string {
	return `select id, state, size_bytes,
		(select id from materials where file_id = files.id limit 1),
		(select assignment_id from assignment_attachments where file_id = files.id),
		(select submission_id from submission_items where file_id = files.id)
		from files where id > '${afterId}' order by id limit ${ROWS_PER_PAGE}`;
}

function rowPage(cf: Cf, databaseId: string, afterId: string): FileRow[] {
	const command = ['d1', 'raw', databaseId, '--quiet', '--sql', rowsSql(afterId)];
	const answer = parsed(cf(command));
	const [first] = Array.isArray(answer) ? (answer as D1Answer[]) : [];
	const rows = first?.results?.rows;
	if (first?.success !== true || !Array.isArray(rows)) throw new Error(INCOMPLETE_ROWS);
	return rows.map(fileRow);
}

function readRows(cf: Cf, databaseId: string): FileRow[] {
	const rows: FileRow[] = [];
	let afterId = '';
	for (;;) {
		const page = rowPage(cf, databaseId, afterId);
		if (page.length === 0) return rows;
		for (const row of page) {
			if (row.id <= afterId) throw new Error(INCOMPLETE_ROWS);
			afterId = row.id;
			rows.push(row);
		}
	}
}

function compare(objects: StoredObject[], rows: FileRow[]) {
	const sizes = new Map(objects.map(({ key, size }) => [key, size]));
	const ids = new Set(rows.map(({ id }) => id));
	const withoutObject = rows.filter(({ id }) => !sizes.has(id));
	const orphans = objects.filter(({ key }) => !ids.has(key));
	return {
		objectCount: objects.length,
		rowCount: rows.length,
		matchedCount: objects.length - orphans.length,
		missing: withoutObject.filter(({ state }) => state === 'attached'),
		pending: withoutObject.filter(({ state }) => state !== 'attached'),
		orphans,
		mismatched: rows.flatMap((row) => {
			const objectBytes = sizes.get(row.id) ?? row.sizeBytes;
			return objectBytes === row.sizeBytes ? [] : [{ ...row, objectBytes }];
		})
	};
}

function reportOf(comparison: Comparison): string[] {
	const { objectCount, rowCount, missing, pending, orphans, mismatched } = comparison;
	const orphanBytes = orphans.reduce((total, { size }) => total + size, 0);
	const states = PENDING_STATES.map(
		(state) => `${state} ${pending.filter((row) => row.state === state).length}`
	);
	return [
		`Objects in the bucket: ${objectCount}. Rows in the database: ${rowCount}.`,
		`Rows without an object that are normal: ${states.join(', ')}.`,
		`Missing files: ${missing.length}`,
		...missing.map(({ id, use }) => `  file ${id}: ${use}`),
		`Objects without a row: ${orphans.length}, ${orphanBytes} bytes in total`,
		`Files with a different size: ${mismatched.length}`,
		...mismatched.map(
			({ id, sizeBytes, objectBytes }) =>
				`  file ${id}: ${sizeBytes} bytes in the database, ${objectBytes} bytes in the bucket`
		)
	];
}

function deleteOrphans(cf: Cf, bucket: string, comparison: Comparison, print: Print): void {
	const { orphans, matchedCount } = comparison;
	if (orphans.length === 0) return;
	if (matchedCount === 0) throw new Error(WRONG_PLACE);
	print(`Deleting ${orphans.length} objects without a row.`);
	for (const { key } of orphans) {
		cf(['r2', 'objects', 'delete', key, '--bucket-name', bucket, '--force', '--quiet']);
	}
	print(`Deleted ${orphans.length} objects. Run the script again to check.`);
}

export function checkFiles(cf: Cf, options: Options, print: Print): boolean {
	const objects = readObjects(cf, options.bucket);
	const comparison = compare(objects, readRows(cf, options.databaseId));
	reportOf(comparison).forEach(print);
	if (options.shouldDeleteOrphans) deleteOrphans(cf, options.bucket, comparison, print);
	const { missing, orphans, mismatched } = comparison;
	return missing.length + orphans.length + mismatched.length === 0;
}

function readArguments(argv: string[]) {
	try {
		return parseArgs({
			args: argv,
			options: {
				remote: { type: 'boolean' },
				'database-id': { type: 'string' },
				bucket: { type: 'string' },
				'delete-orphans': { type: 'boolean' }
			}
		}).values;
	} catch (error) {
		throw new UsageError(error instanceof Error ? error.message : String(error), { cause: error });
	}
}

function optionsFrom(argv: string[]): Options {
	const values = readArguments(argv);
	const { remote, bucket = '', 'database-id': databaseId = '' } = values;
	if (!remote) throw new UsageError('Add --remote: cf has no local R2 bucket to check');
	if (!DATABASE_ID.test(databaseId)) {
		throw new UsageError('--database-id must be the UUID of a D1 database');
	}
	if (!BUCKET_NAME.test(bucket)) throw new UsageError('--bucket must be the name of an R2 bucket');
	return { databaseId, bucket, shouldDeleteOrphans: Boolean(values['delete-orphans']) };
}

function main(argv: string[]): void {
	const isClean = checkFiles(commandRunner(CF), optionsFrom(argv), (line) => console.log(line));
	if (!isClean) process.exitCode = 1;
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
