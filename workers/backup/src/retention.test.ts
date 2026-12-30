import { reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { copyKey, deleteOldCopies } from './retention.ts';

const FIRST_SUNDAY = Date.parse('2027-01-02T19:00:00Z');
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const R2_PAGE = 1000;

const weekKey = (week: number) => copyKey(new Date(FIRST_SUNDAY + week * WEEK_MS));
const weeks = (count: number) => Array.from({ length: count }, (_, week) => weekKey(week));

async function store(keys: string[], content = 'PRAGMA defer_foreign_keys=TRUE;'): Promise<void> {
	await Promise.all(keys.map((key) => env.BACKUPS.put(key, content)));
}

async function storedKeys(): Promise<string[]> {
	const keys: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await env.BACKUPS.list({ cursor });
		keys.push(...page.objects.map(({ key }) => key));
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor);
	return keys;
}

beforeEach(async () => {
	await reset();
});

describe('copyKey', () => {
	it('names a copy after the moment it was taken, to the second', () => {
		expect(copyKey(new Date('2027-01-02T19:00:05.987Z'))).toBe('d1-2027-01-02T19-00-05Z.sql');
	});
});

describe('deleteOldCopies', () => {
	it('deletes exactly the oldest copy when a ninth one arrives', async () => {
		await store(weeks(9));

		await expect(deleteOldCopies(env.BACKUPS, weekKey(8))).resolves.toEqual([weekKey(0)]);

		await expect(storedKeys()).resolves.toEqual(weeks(9).slice(1));
	});

	it('keeps all of eight copies', async () => {
		await store(weeks(8));

		await expect(deleteOldCopies(env.BACKUPS, weekKey(7))).resolves.toEqual([]);

		await expect(storedKeys()).resolves.toEqual(weeks(8));
	});

	it('catches up to eight copies when earlier runs left more', async () => {
		await store(weeks(11));

		await deleteOldCopies(env.BACKUPS, weekKey(10));

		await expect(storedKeys()).resolves.toEqual(weeks(11).slice(3));
	});

	it('deletes nothing more when it runs again', async () => {
		await store(weeks(9));
		await deleteOldCopies(env.BACKUPS, weekKey(8));

		await expect(deleteOldCopies(env.BACKUPS, weekKey(8))).resolves.toEqual([]);

		await expect(storedKeys()).resolves.toEqual(weeks(9).slice(1));
	});

	it('neither counts nor touches objects that are not named like a copy', async () => {
		const others = [
			'd1-2020-01-01.sql',
			'd1-2020-01-01T00-00-00Z.sql.bak',
			'manual-d1-2020-01-01T00-00-00Z.sql',
			'notes.txt'
		];
		await store([...others, ...weeks(9)]);

		await deleteOldCopies(env.BACKUPS, weekKey(8));

		await expect(storedKeys()).resolves.toEqual([...others, ...weeks(9).slice(1)].sort());
	});

	it('neither counts nor touches an empty object', async () => {
		await store(weeks(8));
		await store([weekKey(8)], '');
		await store([weekKey(9)]);

		await deleteOldCopies(env.BACKUPS, weekKey(9));

		await expect(storedKeys()).resolves.toEqual(weeks(10).slice(1));
	});

	it.each([
		['missing', undefined],
		['empty', '']
	])('deletes nothing when the new copy is %s', async (_case, content) => {
		await store(weeks(10));
		if (content !== undefined) await store([weekKey(10)], content);
		const before = await storedKeys();

		await expect(deleteOldCopies(env.BACKUPS, weekKey(10))).rejects.toThrow('is not stored');

		await expect(storedKeys()).resolves.toEqual(before);
	});

	it('sees copies beyond the first page of the bucket listing', async () => {
		await store(Array.from({ length: R2_PAGE }, (_, index) => `d1-000-${index}`));
		await store(weeks(9));

		await expect(deleteOldCopies(env.BACKUPS, weekKey(8))).resolves.toEqual([weekKey(0)]);
	});
});
