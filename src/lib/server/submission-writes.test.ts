import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnSubmission, SentItem } from '#lib/server/submissions.ts';
import {
	createAccount,
	createFileRow,
	createRecord,
	createSampleFile,
	createSampleSection,
	enroll,
	SAMPLE_PDF,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Kind = 'individual' | 'group';
const LINK = 'https://youtu.be/abc';
const DUE = '2090-01-05T23:59:59.999+07:00';
const MISSING_ID = '00000000-0000-4000-8000-00000000dead';

let lecturer: TestAccount;
let student: TestAccount;
let classmate: TestAccount;
let sectionId: string;
let assignmentId: string;

const base = (id = assignmentId) => `/api/sections/${sectionId}/assignments/${id}`;

async function submissionOf(account: TestAccount, id = assignmentId) {
	const path = `${base(id)}/submissions/mine`;
	const response = await send('GET', path, undefined, { cookie: account.cookie });
	return (await response.json<OwnSubmission>()).submission;
}

async function hand(items: SentItem[], account = student, id = assignmentId) {
	const revision = (await submissionOf(account, id))?.revision ?? null;
	const path = `${base(id)}/submissions/mine`;
	return send('PUT', path, { revision, items }, { cookie: account.cookie });
}

async function handFiles(...fileIds: string[]) {
	const response = await hand(fileIds.map((fileId) => ({ fileId })));
	expect(response.status).toBe(200);
}

const upload = (account = student) => createSampleFile(account, sectionId);
async function statusOf(fileId: string, account = student): Promise<number> {
	const path = `/api/sections/${sectionId}/files/${fileId}`;
	const response = await send('GET', path, undefined, { cookie: account.cookie });
	await response.arrayBuffer();
	return response.status;
}

async function stored() {
	const { results } = await env.DB.prepare('select id, state from files').all<{
		id: string;
		state: string;
	}>();
	const { objects } = await env.FILES.list();
	return {
		states: Object.fromEntries(results.map(({ id, state }) => [id, state])),
		keys: objects.map(({ key }) => key).toSorted()
	};
}

async function everything(): Promise<unknown[]> {
	const tables = ['submissions', 'submission_items', 'files'];
	const queries = tables.map((table) => env.DB.prepare(`select * from ${table} order by 1, 2`));
	return [...(await env.DB.batch(queries)).map(({ results }) => results), await stored()];
}

async function assign(kind: Kind): Promise<string> {
	const body = { title: 'Tugas', instructions: '', kind, dueAt: DUE, attachmentFileIds: [] };
	return createRecord(`sections/${sectionId}/assignments`, body, lecturer);
}

async function groupOf(name: string, ...members: TestAccount[]): Promise<string> {
	const headers = { cookie: lecturer.cookie };
	const response = await send('POST', `${base()}/groups`, { name }, headers);
	const { group } = await response.json<{ group: { id: string } }>();
	for (const { id } of members) {
		await send('PUT', `${base()}/group-memberships/${id}`, { groupId: group.id }, headers);
	}
	return group.id;
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount('90000000001', 'student');
	classmate = await createAccount('90000000002', 'student');
	sectionId = await createSampleSection(lecturer);
	for (const { id } of [student, classmate]) await enroll(sectionId, id);
	assignmentId = await assign('individual');
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('replacing a submission', () => {
	it('keeps the sent order, deletes a dropped file and gives back its space', async () => {
		const [dropped, kept, added] = [await upload(), await upload(), await upload()];
		await handFiles(dropped, kept);
		const first = await submissionOf(student);

		const response = await hand([{ url: LINK }, { fileId: added }, { fileId: kept }]);

		const { submission } = await response.json<OwnSubmission>();
		const file = { name: 'contoh.pdf', format: 'pdf', sizeBytes: SAMPLE_PDF.length };
		expect(submission?.items).toEqual([
			{ url: LINK },
			{ file: { id: added, ...file } },
			{ file: { id: kept, ...file } }
		]);
		expect(submission?.revision).not.toBe(first?.revision);
		expect(await submissionOf(student)).toEqual(submission);
		expect(await stored()).toEqual({
			states: { [kept]: 'attached', [added]: 'attached' },
			keys: [kept, added].toSorted()
		});
		expect(await Promise.all([dropped, kept, added].map((id) => statusOf(id)))).toEqual([
			404, 200, 200
		]);
	});

	it('leaves the submissions of others alone', async () => {
		const other = await assign('individual');
		const [mine, elsewhere, theirs] = [await upload(), await upload(), await upload(classmate)];
		await handFiles(mine);
		await hand([{ fileId: elsewhere }], student, other);
		await hand([{ fileId: theirs }], classmate);

		await hand([{ url: LINK }]);

		expect((await stored()).keys).toEqual([elsewhere, theirs].toSorted());
		expect(await submissionOf(student, other)).toMatchObject({
			items: [{ file: { id: elsewhere } }]
		});
		expect(await submissionOf(classmate)).toMatchObject({ items: [{ file: { id: theirs } }] });
	});

	it('leaves the old one whole when a later statement fails', async () => {
		await handFiles(await upload(), await upload());
		const added = await upload();
		const before = await everything();
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const batch = env.DB.batch.bind(env.DB);
		const broken = env.DB.prepare('insert into submission_items (submission_id) values (null)');
		vi.spyOn(env.DB, 'batch').mockImplementationOnce((statements) =>
			batch([...statements, broken])
		);

		expect((await hand([{ fileId: added }])).status).toBe(500);

		expect(await everything()).toEqual(before);
	});
});

describe('a file that the sender may not use', () => {
	async function expectRefused(fileId: string) {
		const kept = await upload();
		await handFiles(kept);
		const before = await everything();
		const response = await hand([{ fileId: kept }, { fileId }, { url: LINK }]);
		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			error: { code: 'validation_failed', fields: [{ field: 'items.1', code: 'unavailable' }] }
		});
		expect(await everything()).toEqual(before);
	}

	it('is an upload of a classmate', async () => expectRefused(await upload(classmate)));

	it('is a file that does not exist', () => expectRefused(MISSING_ID));
	it.each(['reserved', 'deleting', 'attached'])('is an own file that is %s', async (state) => {
		await expectRefused(await createFileRow(student, { state }));
	});

	it('is a file of an own submission for another assignment', async () => {
		const other = await assign('individual');
		const fileId = await upload();
		await hand([{ fileId }], student, other);
		await expectRefused(fileId);
		expect(await statusOf(fileId)).toBe(200);
	});

	it('is a file in the submission of a classmate', async () => {
		const fileId = await upload(classmate);
		await hand([{ fileId }], classmate);
		await expectRefused(fileId);
	});

	it('is the same file twice', async () => {
		const kept = await upload();
		await handFiles(kept);
		const before = await everything();
		expect((await hand([{ fileId: kept }, { fileId: kept }])).status).toBe(422);
		expect(await everything()).toEqual(before);
	});

	it('refuses a first submission as well', async () => {
		const fileId = await upload(classmate);
		const before = await everything();
		expect((await hand([{ fileId }])).status).toBe(422);
		expect(await everything()).toEqual(before);
	});
});

describe('the time of a submission', () => {
	it.each([false, true])('is its arrival at the server, replacing one: %s', async (isReplacing) => {
		vi.useFakeTimers({ toFake: ['Date'] });
		if (isReplacing) await hand([{ url: LINK }]);
		const submittedAt = new Date().toISOString();
		await send('PATCH', base(), { dueAt: submittedAt }, { cookie: lecturer.cookie });
		const revision = (await submissionOf(student))?.revision ?? null;
		const prepare = env.DB.prepare.bind(env.DB);
		vi.spyOn(env.DB, 'prepare').mockImplementation((query) => {
			if (query.includes('from "assignments"')) vi.setSystemTime(Date.now() + 1);
			return prepare(query);
		});

		const path = `${base()}/submissions/mine`;
		const body = { revision, items: [{ url: LINK }] };
		const response = await send('PUT', path, body, { cookie: student.cookie });

		expect(await response.json()).toMatchObject({ submission: { submittedAt, isLate: false } });
	});
});

describe('a student who was moved after opening the screen', () => {
	it('cannot replace the submission of the new group unseen', async () => {
		assignmentId = await assign('group');
		await groupOf('Kelompok 1', student);
		const other = await groupOf('Kelompok 2', classmate);
		await hand([{ url: LINK }], student);
		await hand([{ url: LINK }], classmate);
		const seen = await submissionOf(student);
		const place = `${base()}/group-memberships/${student.id}`;
		await send('PUT', place, { groupId: other }, { cookie: lecturer.cookie });
		const before = await everything();

		const body = { revision: seen?.revision, items: [{ fileId: MISSING_ID }] };
		const path = `${base()}/submissions/mine`;
		const response = await send('PUT', path, body, { cookie: student.cookie });

		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({ error: { code: 'submission_changed' } });
		expect(await everything()).toEqual(before);
	});
});

describe('the files of a submission', () => {
	it('of one student open for that student and the lecturer only', async () => {
		const fileId = await upload();
		await handFiles(fileId);
		const readers = [student, lecturer, classmate];
		expect(await Promise.all(readers.map((reader) => statusOf(fileId, reader)))).toEqual([
			200, 200, 404
		]);
	});

	it('of a group open for its current members and may be kept by any of them', async () => {
		assignmentId = await assign('group');
		const outsider = await createAccount('90000000003', 'student');
		await enroll(sectionId, outsider.id);
		await groupOf('Kelompok 1', student, classmate);
		const other = await groupOf('Kelompok 2', outsider);
		const fileId = await upload();
		await handFiles(fileId);
		const readers = [student, classmate, lecturer, outsider];
		const statuses = () => Promise.all(readers.map((reader) => statusOf(fileId, reader)));
		expect(await statuses()).toEqual([200, 200, 200, 404]);

		const response = await hand([{ fileId }, { url: LINK }], classmate);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			submission: {
				submittedBy: { name: 'Nama 90000000002' },
				items: [{ file: { id: fileId } }, {}]
			}
		});

		const path = `${base()}/group-memberships/${student.id}`;
		await send('PUT', path, { groupId: other }, { cookie: lecturer.cookie });
		expect(await statuses()).toEqual([404, 200, 200, 404]);
		const taken = await hand([{ fileId }], student);
		expect(taken.status).toBe(422);
	});

	it('cannot be deleted as if they were unused', async () => {
		const fileId = await upload();
		await handFiles(fileId);
		const path = `/api/sections/${sectionId}/files/${fileId}`;
		const response = await send('DELETE', path, undefined, { cookie: student.cookie });
		expect(response.status).toBe(404);
		expect(await statusOf(fileId)).toBe(200);
	});
});
