import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	BACKUP_RESERVE_BYTES,
	MAXIMUM_FILE_BYTES,
	STORAGE_LIMIT_BYTES,
	STUDENT_UPLOADS_PER_DAY
} from '#lib/file-rules.ts';
import { UPLOAD_DEADLINE_MS } from '#lib/server/file-uploads.ts';
import { wibDateOf } from '#lib/wib-time.ts';
import {
	count,
	createAccount,
	createFileRow,
	createSampleFile,
	createSampleSection,
	enroll,
	insertRow,
	SAMPLE_PDF,
	send,
	uploadFile,
	type SampleFile,
	type TestAccount
} from '../../../test/setup.ts';

type StoredRow = { id: string; name: string; state: string; size_bytes: number };

const ZIP = 'PK\u0003\u0004 isi contoh';
const OLE = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]);
const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const ROOM_FOR_UPLOADS = STORAGE_LIMIT_BYTES - BACKUP_RESERVE_BYTES;
const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;

let lecturer: TestAccount;
let student: TestAccount;
let sectionId: string;

async function rows(): Promise<StoredRow[]> {
	return (await env.DB.prepare('select * from files').all<StoredRow>()).results;
}

async function storedSizes(): Promise<Record<string, number>> {
	const { objects } = await env.FILES.list();
	return Object.fromEntries(objects.map(({ key, size }) => [key, size]));
}

async function codeOf(response: Response): Promise<string> {
	return (await response.json<{ error: { code: string } }>()).error.code;
}

function remove(account: TestAccount, fileId: string, headers: Record<string, string> = {}) {
	const path = `/api/sections/${sectionId}/files/${fileId}`;
	return send('DELETE', path, undefined, { cookie: account.cookie, ...headers });
}

function openUpload(size: number, sender = lecturer) {
	const { readable, writable } = new FixedLengthStream(size);
	const writer = writable.getWriter();
	return { writer, response: uploadFile(sender, sectionId, { content: readable }) };
}

function countUploads(account: TestAccount, uploads: number, moment = new Date()) {
	return insertRow('file_upload_counts', {
		user_id: account.id,
		day: wibDateOf(moment),
		uploads
	});
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount('0100001', 'student');
	sectionId = await createSampleSection(lecturer);
	await enroll(sectionId, student.id);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('POST /api/sections/:id/files', () => {
	it.each<[string, string, string | Uint8Array<ArrayBuffer>]>([
		['modul 1 – ā.pdf', 'pdf', `sampah di depan ${SAMPLE_PDF}`],
		['slide.PPT', 'ppt', OLE],
		['slide.pptx', 'pptx', ZIP],
		['tugas.doc', 'doc', OLE],
		['tugas.docx', 'docx', ZIP]
	])('stores %s under its id, not under its name', async (name, format, content) => {
		const response = await uploadFile(student, sectionId, { name, content });

		expect(response.status).toBe(201);
		const { file } = await response.json<{ file: { id: string } }>();
		const sizeBytes = new Blob([content]).size;
		expect(file).toEqual({ id: file.id, name, format, sizeBytes });
		expect(await rows()).toMatchObject([{ id: file.id, name, state: 'stored' }]);
		expect(await storedSizes()).toEqual({ [file.id]: sizeBytes });
	});

	it.each<[string, SampleFile]>([
		['a PDF that is a ZIP', { content: ZIP }],
		['a PDF whose mark comes after 1,024 bytes', { content: ' '.repeat(1020) + SAMPLE_PDF }],
		['a DOCX that is a PDF', { name: 'a.docx' }],
		['a DOC that is a ZIP', { name: 'a.doc', content: ZIP }],
		['a PPT that is shorter than its mark', { name: 'a.ppt', content: 'x' }]
	])('refuses %s and keeps nothing but the count', async (_case, sample) => {
		const response = await uploadFile(student, sectionId, sample);

		expect(response.status).toBe(422);
		expect(await codeOf(response)).toBe('file_content_mismatch');
		expect(await rows()).toEqual([]);
		expect(await storedSizes()).toEqual({});
		const uploads = await env.DB.prepare('select uploads from file_upload_counts').first('uploads');
		expect(uploads).toBe(1);
	});

	it.each<[SampleFile, { field: string; code: string }[]]>([
		[{ name: 'modul' }, [{ field: 'name', code: 'unsupported_format' }]],
		[{ name: ' ' }, [{ field: 'name', code: 'required' }]],
		[{ name: 'a/b.pdf' }, [{ field: 'name', code: 'invalid' }]],
		[{ content: '' }, [{ field: 'body', code: 'required' }]]
	])('answers 422 for %j before it takes any room', async (sample, fields) => {
		const response = await uploadFile(lecturer, sectionId, sample);

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({ error: { code: 'validation_failed', fields } });
		expect(await count('files')).toBe(0);
		expect(await count('file_upload_counts')).toBe(0);
	});

	it('refuses a body of unknown length', async () => {
		const { readable } = new TransformStream<Uint8Array, Uint8Array>();
		const response = await uploadFile(lecturer, sectionId, { content: readable });

		expect(response.status).toBe(411);
		expect(await codeOf(response)).toBe('length_required');
	});

	it.each(['lecturer', 'student'] as const)(
		'takes the largest file of a %s as a stream, and not one byte more',
		async (role) => {
			const sender = { lecturer, student }[role];
			const put = vi.spyOn(env.FILES, 'put');
			const size = MAXIMUM_FILE_BYTES[role];
			const tooLarge = await openUpload(size + 1, sender).response;
			expect(tooLarge.status).toBe(413);
			expect(await codeOf(tooLarge)).toBe('file_too_large');
			expect(put).not.toHaveBeenCalled();

			const { writer, response } = openUpload(size, sender);
			await writer.write(new TextEncoder().encode(SAMPLE_PDF));
			await vi.waitUntil(() => put.mock.calls.length === 1);
			expect(put.mock.calls[0]?.[1]).toBeInstanceOf(ReadableStream);
			await writer.write(new Uint8Array(size - SAMPLE_PDF.length));
			await writer.close();

			expect((await response).status).toBe(201);
			expect(Object.values(await storedSizes())).toEqual([size]);
		}
	);

	it('is closed to everyone outside the section and to other sites', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const outsider = await createAccount('0100002', 'student');
		const removed = await createAccount('0100003', 'student');
		await enroll(sectionId, removed.id, 'removed');

		for (const account of [other, outsider, removed]) {
			expect((await uploadFile(account, sectionId)).status).toBe(404);
		}
		expect((await uploadFile({ id: '', cookie: '' }, sectionId)).status).toBe(401);
		const crossSite = await send('POST', `/api/sections/${sectionId}/files?name=a.pdf`, 'x', {
			cookie: lecturer.cookie,
			origin: 'https://other.example'
		});
		expect(await codeOf(crossSite)).toBe('cross_site_request');
		expect(await count('files')).toBe(0);
	});
});

describe('the limits under simultaneous uploads', () => {
	it('fill the storage to its last byte, and let one of two last files in', async () => {
		const size_bytes = ROOM_FOR_UPLOADS - 2 * SAMPLE_PDF.length + 1;
		await createFileRow(lecturer, { size_bytes, state: 'deleting', created_at: 0 });
		vi.spyOn(env.FILES, 'delete').mockRejectedValue(new Error('R2 is down'));
		vi.spyOn(console, 'error').mockImplementation(() => undefined);

		const responses = await Promise.all([
			uploadFile(lecturer, sectionId),
			uploadFile(student, sectionId)
		]);

		expect(responses.map(({ status }) => status).toSorted()).toEqual([201, 409]);
		expect(await codeOf(responses.find(({ status }) => status === 409)!)).toBe('storage_full');
		expect(await count('files')).toBe(2);
		expect(await count('file_upload_counts')).toBe(1);
		await env.DB.prepare('update files set size_bytes = size_bytes - 1 where created_at = 0').run();
		expect((await uploadFile(lecturer, sectionId)).status).toBe(201);
		expect((await uploadFile(lecturer, sectionId)).status).toBe(409);
	});

	it('let one of two uploads in when a student has one left, and all of a lecturer', async () => {
		await countUploads(student, STUDENT_UPLOADS_PER_DAY - 1);
		await countUploads(lecturer, STUDENT_UPLOADS_PER_DAY);

		const send = (account: TestAccount) => uploadFile(account, sectionId);
		const responses = await Promise.all([student, student, lecturer].map(send));

		const statuses = responses.map(({ status }) => status);
		expect(statuses.slice(0, 2).toSorted()).toEqual([201, 429]);
		expect(statuses[2]).toBe(201);
		const refused = responses.find(({ status }) => status === 429)!;
		expect(await codeOf(refused)).toBe('upload_limit_reached');
	});

	it('start again at midnight WIB', async () => {
		const midnight = new Date(`${wibDateOf(new Date(Date.now() + DAY_MS))}T00:00:00+07:00`);
		const lastSecond = new Date(midnight.getTime() - SECOND_MS);
		await countUploads(student, STUDENT_UPLOADS_PER_DAY, lastSecond);
		vi.useFakeTimers({ toFake: ['Date'], now: lastSecond });
		expect((await uploadFile(student, sectionId)).status).toBe(429);

		vi.setSystemTime(midnight);
		expect((await uploadFile(student, sectionId)).status).toBe(201);
	});
});

describe('an upload that is cut off', () => {
	it('is counted while it streams, and leaves nothing when the client disconnects', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const put = vi.spyOn(env.FILES, 'put');
		const { writer, response } = openUpload(1000);
		await writer.write(new TextEncoder().encode(SAMPLE_PDF));
		await vi.waitUntil(() => put.mock.calls.length === 1);
		expect(await rows()).toMatchObject([{ state: 'reserved', size_bytes: 1000 }]);

		await writer.abort(new Error('client is gone')).catch(() => undefined);

		expect((await response).status).toBe(500);
		expect(await rows()).toEqual([]);
		expect(await storedSizes()).toEqual({});
	});

	it('is refused when R2 holds another number of bytes than was reserved', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const put = env.FILES.put.bind(env.FILES);
		const putOther = (key: string) => put(key, '%PDF-') as Promise<R2Object>;
		const stored = vi.spyOn(env.FILES, 'put').mockImplementation(putOther);

		const response = await uploadFile(lecturer, sectionId);

		expect(response.status).toBe(500);
		const fileId = String(stored.mock.calls[0]?.[0]);
		expect(await response.text()).not.toContain(fileId);
		const error: unknown = expect.stringContaining(`bytes for file ${fileId}`);
		expect(log).toHaveBeenCalledWith(expect.objectContaining({ error }));
		expect(await rows()).toEqual([]);
		expect(await storedSizes()).toEqual({});
	});

	it('stays counted after the deadline, when R2 may still finish it', async () => {
		const wait = globalThis.setTimeout;
		vi.spyOn(globalThis, 'setTimeout').mockImplementation((run, delay) =>
			wait(run, delay === UPLOAD_DEADLINE_MS ? 0 : delay)
		);
		const { writer, response } = openUpload(1000);

		expect((await response).status).toBe(408);
		expect(await rows()).toMatchObject([{ state: 'reserved', size_bytes: 1000 }]);
		await writer.abort().catch(() => undefined);
	});
});

describe('DELETE /api/sections/:id/files/:fileId', () => {
	it('deletes an unused file of its uploader only', async () => {
		const fileId = await createSampleFile(student, sectionId);
		const attachedId = await createFileRow(student, { state: 'attached' });
		const crossSite = await remove(student, fileId, { origin: 'https://other.example' });
		expect(crossSite.status).toBe(403);
		expect((await remove(lecturer, fileId)).status).toBe(404);
		expect(await codeOf(await remove(student, attachedId))).toBe('file_not_found');
		expect(await codeOf(await remove(student, MISSING_ID))).toBe('file_not_found');
		expect(await count('files')).toBe(2);

		expect((await remove(student, fileId)).status).toBe(204);

		expect(await rows()).toMatchObject([{ id: attachedId }]);
		expect(await storedSizes()).toEqual({});
	});
});
