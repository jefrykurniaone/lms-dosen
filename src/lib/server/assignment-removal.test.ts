import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createAccount,
	createFileRow,
	createRecord,
	createSampleSection,
	enroll,
	insertRow,
	ORIGIN,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Kind = 'individual' | 'group';

const DUE = '2090-01-05T16:59:59.999Z';
const SENDERS = 40;
const FILES_EACH = 3;

let lecturer: TestAccount;
let student: TestAccount;
let sectionId: string;

const assignmentPath = (id: string) => `/api/sections/${sectionId}/assignments/${id}`;

function remove(id: string, count: number | string | null, account = lecturer, headers = {}) {
	const query = count === null ? '' : `?submissionCount=${count}`;
	const path = `${assignmentPath(id)}${query}`;
	return send('DELETE', path, undefined, { cookie: account.cookie, ...headers });
}

async function errorOf(response: Response) {
	const { error } = await response.json<{ error: { code: string; fields: unknown[] } }>();
	return { status: response.status, code: error.code, fields: error.fields };
}

async function storedFile(uploader: TestAccount): Promise<string> {
	const id = await createFileRow(uploader, { state: 'attached' });
	await env.FILES.put(id, 'isi');
	return id;
}

async function assign(kind: Kind, attachments = 1): Promise<string> {
	const body = { title: 'Tugas', instructions: '', kind, attachmentFileIds: [], dueAt: DUE };
	const id = await createRecord(`sections/${sectionId}/assignments`, body, lecturer);
	for (let position = 0; position < attachments; position += 1) {
		const fileId = await storedFile(lecturer);
		await insertRow('assignment_attachments', {
			assignment_id: id,
			position,
			file_id: fileId
		});
	}
	return id;
}

async function addStudent(): Promise<TestAccount> {
	const id = crypto.randomUUID();
	await insertRow('users', {
		id,
		name: 'Mahasiswa Contoh',
		email: `${id}@contoh.invalid`,
		username: id,
		role: 'student',
		created_at: 0,
		updated_at: 0
	});
	await enroll(sectionId, id);
	return { id, cookie: '' };
}

async function group(assignmentId: string, name: string, ...members: TestAccount[]) {
	const id = crypto.randomUUID();
	await insertRow('assignment_groups', {
		id,
		assignment_id: assignmentId,
		name,
		name_key: name.toLowerCase(),
		created_at: 0,
		updated_at: 0
	});
	for (const member of members) {
		await insertRow('assignment_group_members', {
			assignment_id: assignmentId,
			student_id: member.id,
			group_id: id
		});
	}
	return id;
}

async function handIn(
	assignmentId: string,
	sender: TestAccount,
	groupId: string | null = null,
	fileCount = 1
) {
	const id = crypto.randomUUID();
	await insertRow('submissions', {
		id,
		assignment_id: assignmentId,
		student_id: groupId ? null : sender.id,
		group_id: groupId,
		submitted_by: sender.id,
		submitted_at: 0,
		revision: 1
	});
	for (let position = 0; position < fileCount; position += 1) {
		const fileId = await storedFile(sender);
		await insertRow('submission_items', { submission_id: id, position, file_id: fileId });
	}
}

async function snapshot() {
	const read = async (query: string) => (await env.DB.prepare(query).all()).results;
	return {
		assignments: await read('select id, title, kind from assignments order by id'),
		attachments: await read('select * from assignment_attachments order by file_id'),
		groups: await read('select * from assignment_groups order by id'),
		members: await read('select * from assignment_group_members order by student_id'),
		submissions: await read('select * from submissions order by id'),
		items: await read('select * from submission_items order by submission_id, position'),
		files: await read('select id, state, size_bytes from files order by id'),
		keys: (await env.FILES.list()).objects.map(({ key }) => key).sort()
	};
}

async function usedBytes(): Promise<number> {
	const response = await send('GET', '/api/storage-limits', undefined, {
		cookie: lecturer.cookie
	});
	return (await response.json<{ storage: { usedBytes: number } }>()).storage.usedBytes;
}

async function groupWork(): Promise<string> {
	const id = await assign('group', 2);
	const [one, two] = [await addStudent(), await addStudent()];
	await handIn(id, one, await group(id, 'Kelompok 1', one), 2);
	await group(id, 'Kelompok 2', two);
	return id;
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
	student = await createAccount('90000000001', 'student');
	await enroll(sectionId, student.id);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('deleting an assignment', () => {
	it('removes more than 100 files and leaves the other assignment as it was', async () => {
		const kept = await groupWork();
		const before = await snapshot();
		const usedBefore = await usedBytes();
		const doomed = await assign('individual', FILES_EACH);
		for (let sender = 0; sender < SENDERS; sender += 1) {
			await handIn(doomed, await addStudent(), null, FILES_EACH);
		}
		const added = (await snapshot()).files.length - before.files.length;
		expect(added).toBeGreaterThan(100);

		const response = await remove(doomed, SENDERS);

		expect(response.status).toBe(204);
		expect(await snapshot()).toEqual(before);
		expect(await usedBytes()).toBe(usedBefore);
		expect(before.assignments).toMatchObject([{ id: kept }]);
	});

	it('removes the groups, their members and the answers of a group assignment', async () => {
		const id = await groupWork();
		await env.DB.prepare("update enrollments set status = 'removed'").run();

		expect((await remove(id, 1)).status).toBe(204);

		const after = await snapshot();
		expect(Object.values(after).flat()).toEqual([]);
	});

	it('removes an assignment that has nothing, and then says it is gone', async () => {
		const id = await assign('individual', 0);

		expect((await remove(id, 0)).status).toBe(204);
		expect((await snapshot()).assignments).toEqual([]);
		expect(await errorOf(await remove(id, 0))).toMatchObject({
			status: 404,
			code: 'assignment_not_found'
		});
	});
});

describe('a count that is not the number of submissions', () => {
	const changed = { status: 409, code: 'submissions_changed' };

	it.each([0, 2])('deletes and releases nothing when %i is sent for 1', async (sent) => {
		const id = await groupWork();
		const before = await snapshot();

		expect(await errorOf(await remove(id, sent))).toMatchObject(changed);
		expect(await snapshot()).toEqual(before);
	});

	it('cancels everything when an answer arrives just before the write', async () => {
		const id = await groupWork();
		const late = await addStudent();
		const lateGroup = await group(id, 'Kelompok 3', late);
		const batch = env.DB.batch.bind(env.DB);
		let before: Awaited<ReturnType<typeof snapshot>> | undefined;
		vi.spyOn(env.DB, 'batch').mockImplementationOnce(async (statements) => {
			await handIn(id, late, lateGroup);
			before = await snapshot();
			return batch(statements);
		});

		expect(await errorOf(await remove(id, 1))).toMatchObject(changed);
		expect(await snapshot()).toEqual(before);
		expect((await remove(id, 2)).status).toBe(204);
	});

	it('counts the answer of a student who was removed from the Kelas', async () => {
		const id = await assign('individual');
		await handIn(id, student);
		await env.DB.prepare("update enrollments set status = 'removed'").run();

		expect(await errorOf(await remove(id, 0))).toMatchObject(changed);
		expect((await remove(id, 1)).status).toBe(204);
	});

	it.each([
		[null, 'required'],
		['', 'invalid'],
		['-1', 'invalid'],
		['1.5', 'invalid'],
		['satu', 'invalid']
	])('refuses the count %j', async (sent, code) => {
		const id = await assign('individual');
		const before = await snapshot();

		expect(await errorOf(await remove(id, sent))).toEqual({
			status: 422,
			code: 'validation_failed',
			fields: [{ field: 'submissionCount', code }]
		});
		expect(await snapshot()).toEqual(before);
	});
});

describe('who may delete an assignment', () => {
	let id: string;

	beforeEach(async () => {
		id = await assign('individual');
		await handIn(id, student);
	});

	it('refuses a student, another lecturer, a visitor and another site', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const before = await snapshot();
		const visitor = { id: '', cookie: '' };
		const elsewhere = { origin: `${ORIGIN}.invalid` };

		expect((await remove(id, 1, student)).status).toBe(403);
		expect((await remove(id, 1, other)).status).toBe(404);
		expect((await remove(id, 1, visitor)).status).toBe(401);
		expect((await remove(id, 1, lecturer, elsewhere)).status).toBe(403);
		expect(await snapshot()).toEqual(before);
	});

	it('does not delete the assignment of another Kelas', async () => {
		const before = await snapshot();
		sectionId = await createSampleSection(lecturer, '1B');

		expect(await errorOf(await remove(id, 1))).toMatchObject({
			status: 404,
			code: 'assignment_not_found'
		});
		expect(await snapshot()).toEqual(before);
	});

	it('keeps the released files for a later cleanup when the bucket fails', async () => {
		vi.spyOn(env.FILES, 'delete').mockRejectedValueOnce(new Error('bucket down'));
		vi.spyOn(console, 'error').mockImplementation(() => {});

		expect((await remove(id, 1)).status).toBe(204);

		const { files, assignments } = await snapshot();
		expect(assignments).toEqual([]);
		expect(files.map(({ state }) => state)).toEqual(['deleting', 'deleting']);
	});
});
