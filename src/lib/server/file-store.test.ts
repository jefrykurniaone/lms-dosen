import { env } from 'cloudflare:workers';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_RESERVE_BYTES } from '#lib/file-rules.ts';
import { files, materials } from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import {
	areAllAttachable,
	attachFiles,
	purgeExpiredFiles,
	purgeFiles,
	readUsedBytes,
	releaseFiles,
	UNUSED_FILE_TTL_MS
} from '#lib/server/file-store.ts';
import {
	count,
	createAccount,
	createFileRow,
	createSampleFile,
	createSampleSection,
	SAMPLE_PDF,
	uploadFile,
	type TestAccount
} from '../../../test/setup.ts';

const MANY_FILES = 1001;
const FILES_PER_CLEANUP = 20;
const RACES = 8;
const IDS_PER_LOG = 5;
const NOW = new Date();
const EXPIRED_AT = NOW.getTime() - UNUSED_FILE_TTL_MS - 1;

let lecturer: TestAccount;
let sectionId: string;

async function stateOf(fileId: string): Promise<string | null> {
	return env.DB.prepare('select state from files where id = ?').bind(fileId).first('state');
}

async function storedKeys(): Promise<string[]> {
	return (await env.FILES.list()).objects.map(({ key }) => key);
}

async function storeAgainst(uploader: TestAccount, change = {}): Promise<string> {
	const id = await createFileRow(uploader, change);
	await env.FILES.put(id, SAMPLE_PDF);
	return id;
}

function backdate(fileId: string) {
	return env.DB.prepare('update files set created_at = ? where id = ?')
		.bind(EXPIRED_AT, fileId)
		.run();
}

async function createMaterial(fileId: string, uploader = lecturer): Promise<boolean> {
	const db = getDb();
	const id = crypto.randomUUID();
	const isCreated = sql`exists (select 1 from ${materials} where ${materials.id} = ${id})`;
	const [created] = await db.batch([
		db
			.insert(materials)
			.select(
				sql`select ${id}, ${sectionId}, 'Pertemuan 1', 0, ${fileId}, 0, 0 where ${areAllAttachable([fileId], uploader.id)}`
			)
			.returning({ id: materials.id }),
		attachFiles([fileId], uploader.id, isCreated)
	]);
	return created.length > 0;
}

function failR2Delete() {
	const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
	const failing = vi.spyOn(env.FILES, 'delete').mockRejectedValue(new Error('R2 is down'));
	return { log, repair: () => failing.mockRestore() };
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('attaching a file', () => {
	it('takes a stored file of the same uploader once', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const fileId = await createFileRow(lecturer);

		expect(await createMaterial(fileId, other)).toBe(false);
		expect(await stateOf(fileId)).toBe('stored');
		expect(await createMaterial(fileId)).toBe(true);
		expect(await stateOf(fileId)).toBe('attached');
		expect(await createMaterial(fileId)).toBe(false);
		expect(await count('materials')).toBe(1);
	});

	it.each(['reserved', 'attached', 'deleting'])('refuses a file that is %s', async (state) => {
		const fileId = await createFileRow(lecturer, { state });

		expect(await createMaterial(fileId)).toBe(false);
		expect(await stateOf(fileId)).toBe(state);
	});

	it('counts every file of a list, and refuses one that is named twice', async () => {
		const ids = [await createFileRow(lecturer), await createFileRow(lecturer)];
		const isAccepted = async (list: string[]) => {
			const row = await getDb().get<{ is: number }>(
				sql`select ${areAllAttachable(list, lecturer.id)} as "is"`
			);
			return row.is === 1;
		};

		expect(await isAccepted(ids)).toBe(true);
		expect(await isAccepted([])).toBe(true);
		expect(await isAccepted([ids[0]!, ids[0]!])).toBe(false);
		expect(await isAccepted([...ids, 'missing'])).toBe(false);
	});

	it('lets one of two simultaneous attachments through', async () => {
		const fileId = await createFileRow(lecturer);

		const results = await Promise.all([createMaterial(fileId), createMaterial(fileId)]);

		expect(results.toSorted()).toEqual([false, true]);
		expect(await count('materials')).toBe(1);
	});

	it('and expiring it at once never leaves a material without its object', async () => {
		for (let turn = 0; turn < RACES; turn += 1) {
			const fileId = await storeAgainst(lecturer, { created_at: EXPIRED_AT });
			const attach = () => createMaterial(fileId);
			const expire = () => purgeExpiredFiles(NOW);
			const order = turn % 2 === 0 ? [attach, expire] : [expire, attach];
			const isAttached = (await Promise.all(order.map((run) => run()))).includes(true);

			expect(await stateOf(fileId)).toBe(isAttached ? 'attached' : null);
			expect((await storedKeys()).includes(fileId)).toBe(isAttached);
		}
	});
});

describe('releasing and purging files', () => {
	it('frees the files that a batch stops using, together with their objects', async () => {
		const [kept, dropped] = [await storeAgainst(lecturer), await storeAgainst(lecturer)];
		await createMaterial(kept);
		await createMaterial(dropped);
		const isDropped = eq(materials.fileId, dropped);
		const db = getDb();

		const [released] = await db.batch([
			releaseFiles(db.select({ id: materials.fileId }).from(materials).where(isDropped)),
			db.delete(materials).where(isDropped)
		]);
		expect(released).toEqual([{ id: dropped }]);
		expect(await stateOf(dropped)).toBe('deleting');
		await purgeFiles([kept, dropped]);

		expect(await storedKeys()).toEqual([kept]);
		expect(await stateOf(dropped)).toBeNull();
		expect(await stateOf(kept)).toBe('attached');
	});

	it('releases nothing when the condition of the batch is false', async () => {
		const fileId = await createFileRow(lecturer, { state: 'attached' });

		expect(await releaseFiles([fileId], sql`1 = 0`)).toEqual([]);
		expect(await stateOf(fileId)).toBe('attached');
	});

	it('deletes more files at once than one R2 call and one D1 query accept', async () => {
		const ids = Array.from({ length: MANY_FILES }, () => crypto.randomUUID());
		await env.DB.prepare(
			`insert into files select value, 'a.pdf', 'pdf', 1, 'attached', ?, 0 from json_each(?)`
		)
			.bind(lecturer.id, JSON.stringify(ids))
			.run();
		await Promise.all(ids.slice(-2).map((id) => env.FILES.put(id, 'x')));

		expect(await releaseFiles(ids)).toHaveLength(MANY_FILES);
		await purgeFiles(ids);

		expect(await count('files')).toBe(0);
		expect(await storedKeys()).toEqual([]);
	});

	it('logs how many files a failed cleanup was about, and the first few ids', async () => {
		const ids: string[] = [];
		for (let made = 0; made <= IDS_PER_LOG; made += 1) {
			ids.push(await createFileRow(lecturer, { state: 'deleting' }));
		}
		const { log } = failR2Delete();

		await purgeFiles(ids);
		await purgeExpiredFiles(NOW);

		const fileCount = ids.length;
		expect(log).toHaveBeenNthCalledWith(
			1,
			expect.objectContaining({ fileCount, fileIds: ids.slice(0, IDS_PER_LOG) })
		);
		expect(log).toHaveBeenNthCalledWith(2, expect.objectContaining({ fileCount }));
	});

	it('keeps counting a file that R2 could not delete, until a later upload succeeds', async () => {
		const fileId = await storeAgainst(lecturer, { state: 'deleting' });
		const { log, repair } = failR2Delete();
		await purgeFiles([fileId]);
		expect(log).toHaveBeenCalledOnce();
		const about = { fileCount: 1, fileIds: [fileId] };
		expect(log).toHaveBeenCalledWith(expect.objectContaining(about));
		expect((await uploadFile(lecturer, sectionId, { content: 'not a PDF' })).status).toBe(422);
		expect(await readUsedBytes()).toBe(
			BACKUP_RESERVE_BYTES + SAMPLE_PDF.length + 'not a PDF'.length
		);
		expect(await storedKeys()).toHaveLength(2);

		repair();
		const newId = await createSampleFile(lecturer, sectionId);

		expect(await storedKeys()).toEqual([newId]);
		expect(await readUsedBytes()).toBe(BACKUP_RESERVE_BYTES + SAMPLE_PDF.length);
	});
});

describe('files that stay unused', () => {
	it('go after 24 hours, whether their upload finished or not', async () => {
		const expired = { created_at: EXPIRED_AT };
		const stored = await storeAgainst(lecturer, expired);
		const reserved = await storeAgainst(lecturer, { ...expired, state: 'reserved' });
		const attached = await storeAgainst(lecturer, { ...expired, state: 'attached' });
		const recent = await storeAgainst(lecturer, { created_at: EXPIRED_AT + 1 });

		await purgeExpiredFiles(NOW);

		expect(await Promise.all([stored, reserved].map(stateOf))).toEqual([null, null]);
		expect((await storedKeys()).toSorted()).toEqual([attached, recent].toSorted());
	});

	it('go at most 20 per upload', async () => {
		for (let made = 0; made <= FILES_PER_CLEANUP; made += 1) {
			await createFileRow(lecturer, { created_at: EXPIRED_AT });
		}

		await createSampleFile(lecturer, sectionId);
		expect(await count('files')).toBe(2);
		await createSampleFile(lecturer, sectionId);
		expect(await count('files')).toBe(2);
	});

	it('leave no object behind when their upload finishes after the cleanup', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const put = vi.spyOn(env.FILES, 'put');
		const { readable, writable } = new FixedLengthStream(SAMPLE_PDF.length);
		const response = uploadFile(lecturer, sectionId, { content: readable });
		await vi.waitUntil(() => put.mock.calls.length === 1);
		const [{ id } = { id: '' }] = await getDb().select({ id: files.id }).from(files);
		await backdate(id);
		await purgeExpiredFiles(NOW);
		expect(await stateOf(id)).toBeNull();

		const writer = writable.getWriter();
		await writer.write(new TextEncoder().encode(SAMPLE_PDF));
		await writer.close();

		const refused = await response;
		expect(refused.status).toBe(500);
		expect(await refused.text()).not.toContain(id);
		const error: unknown = expect.stringContaining(`The reservation of file ${id} is gone`);
		expect(log).toHaveBeenCalledWith(expect.objectContaining({ error }));
		expect(await storedKeys()).toEqual([]);
	});
});
