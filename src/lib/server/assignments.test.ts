import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
	type TestAccount
} from '../../../test/setup.ts';

type Assignment = {
	id: string;
	title: string;
	kind: string;
	closedAt: string | null;
	attachments: { id: string; name: string }[];
};

const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const DUE = '2090-01-05T23:59:59.999+07:00';

let lecturer: TestAccount;
let student: TestAccount;
let sectionId: string;

function pathOf(id = '', section = sectionId) {
	return `/api/sections/${section}/assignments${id && `/${id}`}`;
}

function call(method: string, path: string, account: TestAccount | null, body?: unknown) {
	return send(method, path, body, account ? { cookie: account.cookie } : {});
}

function inputOf(change: object = {}) {
	const sample = { title: 'Esai', instructions: '', kind: 'individual', dueAt: DUE };
	return { ...sample, attachmentFileIds: [], ...change };
}

function add(change: object = {}, account = lecturer, section = sectionId) {
	return call('POST', pathOf('', section), account, inputOf(change));
}

function change(id: string, body: object, account = lecturer, section = sectionId) {
	return call('PATCH', pathOf(id, section), account, body);
}

const assignmentOf = async (response: Response) =>
	(await response.json<{ assignment: Assignment }>()).assignment;

async function read(id: string, account = lecturer): Promise<Assignment> {
	return assignmentOf(await call('GET', pathOf(id), account));
}

function uploads(amount: number): Promise<string[]> {
	const upload = () => createSampleFile(lecturer, sectionId);
	return Promise.all(Array.from({ length: amount }, upload));
}

async function errorOf(response: Response) {
	const { error } = await response.json<{ error: { code: string; fields: unknown[] } }>();
	return { status: response.status, code: error.code, fields: error.fields };
}

const UNAVAILABLE = {
	status: 422,
	code: 'validation_failed',
	fields: [{ field: 'attachmentFileIds', code: 'unavailable' }]
};

async function states(ids: string[]): Promise<unknown[]> {
	const query = env.DB.prepare('select state from files where id = ?');
	return Promise.all(ids.map((id) => query.bind(id).first('state')));
}

const attachedIds = async (id: string) => (await read(id)).attachments.map((file) => file.id);

function answer(assignmentId: string) {
	return insertRow('submissions', {
		id: crypto.randomUUID(),
		assignment_id: assignmentId,
		student_id: student.id,
		submitted_by: student.id,
		submitted_at: 0,
		revision: 1
	});
}

function beforeNextWrite(step: () => Promise<unknown>) {
	const batch = env.DB.batch.bind(env.DB);
	vi.spyOn(env.DB, 'batch').mockImplementationOnce(async (statements) => {
		await step();
		return batch(statements);
	});
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount('90000000001', 'student');
	sectionId = await createSampleSection(lecturer);
	await enroll(sectionId, student.id);
});

afterEach(() => vi.restoreAllMocks());

describe('creating an assignment', () => {
	it('stores it with its attachments in the given order', async () => {
		const [first, second] = await uploads(2);
		const instructions = '<script>x</script>\n**tebal**';
		const response = await add({ instructions, attachmentFileIds: [second, first] });
		expect(response.status).toBe(201);
		const assignment = await assignmentOf(response);
		expect(assignment).toMatchObject({
			title: 'Esai',
			instructions,
			dueAt: new Date(DUE).toISOString()
		});
		expect(assignment.closedAt).toBeNull();
		expect(assignment.attachments.map(({ id }) => id)).toEqual([second, first]);
		expect(await states([first!, second!])).toEqual(['attached', 'attached']);
		expect(await read(assignment.id)).toEqual(assignment);
	});

	it('answers assignment_not_found for one of another Kelas', async () => {
		const second = await createSampleSection(lecturer, '1B');
		const { id } = await assignmentOf(await add({}, lecturer, second));
		for (const response of [await call('GET', pathOf(id), lecturer), await change(id, inputOf())]) {
			expect((await errorOf(response)).code).toBe('assignment_not_found');
		}
		const emptied = await change(MISSING_ID, { attachmentFileIds: [] });
		expect((await errorOf(emptied)).code).toBe('assignment_not_found');
	});
	it('refuses a student, another lecturer and another site', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const { id } = await assignmentOf(await add());
		const elsewhere = { cookie: lecturer.cookie, origin: 'https://elsewhere.example' };
		expect((await add({}, student)).status).toBe(403);
		expect((await change(id, { title: 'Lain' }, student)).status).toBe(403);
		expect((await add({}, other)).status).toBe(404);
		expect((await change(id, { title: 'Lain' }, other)).status).toBe(404);
		for (const [method, path] of [['POST', pathOf()] as const, ['PATCH', pathOf(id)] as const]) {
			const refusal = await errorOf(await send(method, path, inputOf(), elsewhere));
			expect(refusal.code).toBe('cross_site_request');
		}
		expect(await count('assignments')).toBe(1);
		expect((await read(id)).title).toBe('Esai');
	});
});

describe('who sees an assignment', () => {
	it('shows it and its attachment to a student of the Kelas only', async () => {
		const [fileId] = await uploads(1);
		const { id } = await assignmentOf(await add({ attachmentFileIds: [fileId] }));
		const download = `/api/sections/${sectionId}/files/${fileId}`;
		const outsider = await createAccount('90000000002', 'student');
		await enroll(await createSampleSection(lecturer, '1B'), outsider.id);
		expect((await read(id, student)).title).toBe('Esai');
		const bytes = await (await call('GET', download, student)).arrayBuffer();
		expect(new TextDecoder().decode(bytes)).toBe(SAMPLE_PDF);
		for (const path of [pathOf(), pathOf(id), download]) {
			expect((await call('GET', path, outsider)).status).toBe(404);
			expect((await call('GET', path, null)).status).toBe(401);
		}
	});

	it('lists the open ones by nearest deadline, then the closed ones newest first', async () => {
		for (const [title, day, closedAt] of [
			['Jauh', 9, null],
			['Tutup lama', 1, 1000],
			['Dekat', 2, null],
			['Tutup baru', 3, 2000]
		] as const) {
			const { id } = await assignmentOf(await add({ title, dueAt: `2090-02-0${day}T10:00:00Z` }));
			const close = env.DB.prepare('update assignments set closed_at = ? where id = ?');
			await close.bind(closedAt, id).run();
		}
		const response = await call('GET', pathOf(), student);
		const { assignments } = await response.json<{ assignments: Assignment[] }>();
		const titles = assignments.map(({ title }) => title);
		expect(titles).toEqual(['Dekat', 'Jauh', 'Tutup baru', 'Tutup lama']);
		expect(assignments[0]).toEqual({
			id: expect.any(String) as string,
			title: 'Dekat',
			kind: 'individual',
			dueAt: '2090-02-02T10:00:00.000Z',
			closedAt: null
		});
	});
});

describe('changing an assignment', () => {
	it('changes the sent fields only, and closes and reopens', async () => {
		const { id } = await assignmentOf(await add({ instructions: 'Tetap' }));
		const dueAt = '2000-01-01T00:00:00.000Z';
		const closed = await assignmentOf(await change(id, { dueAt, isClosed: true }));
		expect(closed).toMatchObject({ title: 'Esai', instructions: 'Tetap', dueAt });
		expect(closed.closedAt).toMatch(/Z$/);
		await scheduler.wait(2);
		const again = await assignmentOf(await change(id, { isClosed: true }));
		expect(again.closedAt).toBe(closed.closedAt);
		expect((await assignmentOf(await change(id, { title: 'Baru' }))).closedAt).not.toBeNull();
		expect((await assignmentOf(await change(id, { isClosed: false }))).closedAt).toBeNull();
	});

	it('adds, reorders and removes attachments, and deletes the removed file', async () => {
		const [dropped, kept, first, second] = await uploads(4);
		const { id } = await assignmentOf(await add({ attachmentFileIds: [dropped, kept] }));
		const response = await change(id, { attachmentFileIds: [first, kept, second] });
		expect(response.status).toBe(200);
		expect(await attachedIds(id)).toEqual([first, kept, second]);
		expect(await states([first!, kept!, second!])).toEqual(['attached', 'attached', 'attached']);
		expect(await states([dropped!])).toEqual([null]);
		expect(await env.FILES.head(dropped!)).toBeNull();
		await change(id, { attachmentFileIds: [] });
		expect(await count('files')).toBe(0);
	});

	it('writes nothing when one attachment is not usable', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const [old, added, taken] = await uploads(3);
		await add({ attachmentFileIds: [taken] });
		const { id } = await assignmentOf(await add({ attachmentFileIds: [old] }));
		for (const unusable of [taken, MISSING_ID, await createFileRow(other)]) {
			const attachmentFileIds = [added, unusable];
			const created = await add({ attachmentFileIds });
			const changed = await change(id, { title: 'Baru', kind: 'group', attachmentFileIds });
			expect(await errorOf(created)).toEqual(UNAVAILABLE);
			expect(await errorOf(changed)).toEqual(UNAVAILABLE);
		}
		expect(await count('assignments')).toBe(2);
		expect(await read(id)).toMatchObject({ title: 'Esai', kind: 'individual' });
		expect(await attachedIds(id)).toEqual([old]);
		expect(await states([old!, added!, taken!])).toEqual(['attached', 'stored', 'attached']);
	});
});

describe('the kind of an assignment', () => {
	const LOCKED = { status: 409, code: 'assignment_has_submissions', fields: [] };

	async function withAttachment() {
		const [old, added] = await uploads(2);
		const { id } = await assignmentOf(await add({ attachmentFileIds: [old] }));
		return { id, old: old!, added: added! };
	}

	async function expectUntouched({ id, old, added }: Awaited<ReturnType<typeof withAttachment>>) {
		expect((await read(id)).kind).toBe('individual');
		expect(await attachedIds(id)).toEqual([old]);
		expect(await states([old, added])).toEqual(['attached', 'stored']);
	}

	it('changes while nothing is submitted, and stays once something is', async () => {
		const sample = await withAttachment();
		expect((await change(sample.id, { kind: 'group' })).status).toBe(200);
		await change(sample.id, { kind: 'individual' });
		await answer(sample.id);
		const attachmentFileIds = [sample.added];
		const response = await change(sample.id, { kind: 'group', attachmentFileIds });
		expect(await errorOf(response)).toEqual(LOCKED);
		await expectUntouched(sample);
		expect((await change(sample.id, { kind: 'individual', title: 'Baru' })).status).toBe(200);
	});

	it.each([true, false])(
		'stays when a submission arrives just before the write (attachments: %s)',
		async (hasAttachments) => {
			const sample = await withAttachment();
			beforeNextWrite(() => answer(sample.id));
			const attachmentFileIds = hasAttachments ? [sample.added] : undefined;
			const response = await change(sample.id, { kind: 'group', attachmentFileIds });
			expect(await errorOf(response)).toEqual(LOCKED);
			await expectUntouched(sample);
		}
	);
});

describe('two changes of the attachments at once', () => {
	it('changes nothing when a kept attachment was removed meanwhile', async () => {
		const [kept, added] = await uploads(2);
		const { id } = await assignmentOf(await add({ attachmentFileIds: [kept] }));
		beforeNextWrite(() => change(id, { attachmentFileIds: [] }));
		const response = await change(id, { attachmentFileIds: [kept, added] });
		expect(await errorOf(response)).toEqual(UNAVAILABLE);
		expect(await attachedIds(id)).toEqual([]);
		expect(await states([added!])).toEqual(['stored']);
	});

	it('releases a file that was attached meanwhile and is not in the list', async () => {
		const [meanwhile, last] = await uploads(2);
		const { id } = await assignmentOf(await add());
		beforeNextWrite(() => change(id, { attachmentFileIds: [meanwhile] }));
		expect((await change(id, { attachmentFileIds: [last] })).status).toBe(200);
		expect(await attachedIds(id)).toEqual([last]);
		expect(await states([meanwhile!, last!])).toEqual([null, 'attached']);
	});
});
