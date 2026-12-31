import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnSubmission } from '#lib/server/submissions.ts';
import {
	createAccount,
	createFileRow,
	createRecord,
	createSampleSection,
	enroll,
	ORIGIN,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Kind = 'individual' | 'group';

const LINK = 'https://youtu.be/abc';
const OTHER_LINK = 'https://www.youtube.com/watch?v=def';
const HOUR_MS = 60 * 60 * 1000;
const MISSING_ID = '00000000-0000-4000-8000-00000000dead';

let lecturer: TestAccount;
let student: TestAccount;
let classmate: TestAccount;
let sectionId: string;
let assignmentId: string;
let dueAt: number;

const base = () => `/api/sections/${sectionId}/assignments/${assignmentId}`;
const mine = () => `${base()}/submissions/mine`;

function get(account = student) {
	return send('GET', mine(), undefined, { cookie: account.cookie });
}

function put(body: unknown, account = student, headers = {}) {
	return send('PUT', mine(), body, { cookie: account.cookie, ...headers });
}

async function view(account = student): Promise<OwnSubmission> {
	const response = await get(account);
	expect(response.status).toBe(200);
	return response.json();
}

async function hand(url = LINK, account = student) {
	const { submission } = await view(account);
	return put({ revision: submission?.revision ?? null, items: [{ url }] }, account);
}

async function errorOf(response: Response) {
	const { error } = await response.json<{ error: { code: string; fields: unknown[] } }>();
	return { status: response.status, code: error.code, fields: error.fields };
}

async function rows(): Promise<unknown[]> {
	const [submissions, items] = await env.DB.batch([
		env.DB.prepare('select * from submissions order by id'),
		env.DB.prepare('select * from submission_items order by submission_id, position')
	]);
	return [submissions?.results, items?.results];
}

function at(moment: number) {
	vi.useFakeTimers({ toFake: ['Date'], now: moment });
}

async function change(body: object) {
	const response = await send('PATCH', base(), body, { cookie: lecturer.cookie });
	expect(response.status).toBe(200);
}

const moveDeadline = (moment: number) => change({ dueAt: new Date(moment).toISOString() });

async function assign(kind: Kind) {
	const body = { title: 'Tugas', instructions: '', kind, attachmentFileIds: [] };
	const path = `sections/${sectionId}/assignments`;
	const sent = { ...body, dueAt: new Date(dueAt).toISOString() };
	assignmentId = await createRecord(path, sent, lecturer);
}

async function group(name: string, ...members: TestAccount[]): Promise<string> {
	const path = `${base()}/groups`;
	const response = await send('POST', path, { name }, { cookie: lecturer.cookie });
	const { group: created } = await response.json<{ group: { id: string } }>();
	for (const { id } of members) {
		const address = `${base()}/group-memberships/${id}`;
		await send('PUT', address, { groupId: created.id }, { cookie: lecturer.cookie });
	}
	return created.id;
}

beforeEach(async () => {
	dueAt = Date.now() + HOUR_MS;
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount('90000000001', 'student');
	classmate = await createAccount('90000000002', 'student');
	sectionId = await createSampleSection(lecturer);
	for (const { id } of [student, classmate]) await enroll(sectionId, id);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe.each<Kind>(['individual', 'group'])('the state of an %s assignment', (kind) => {
	beforeEach(async () => {
		await assign(kind);
		if (kind === 'group') await group('Kelompok 1', student, classmate);
	});

	it.each([
		['open', 0, null],
		['open', 0, 0],
		['late', 1, null],
		['late', 2, 1]
	])('is %s %i ms after the deadline, handed in %s ms after it', async (state, now, handedIn) => {
		if (handedIn !== null) {
			at(dueAt + handedIn);
			expect((await hand(OTHER_LINK)).status).toBe(200);
		}
		at(dueAt + now);
		expect((await view()).state).toBe(state);
		const response = await hand();
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			state,
			submission: {
				submittedAt: new Date(dueAt + now).toISOString(),
				isLate: now > 0,
				submittedBy: { name: 'Nama 90000000001' },
				items: [{ url: LINK }]
			}
		});
	});

	it('is locked one millisecond after the deadline for work of the last moment', async () => {
		at(dueAt);
		await hand();
		const before = await rows();
		at(dueAt + 1);
		expect(await view()).toMatchObject({ state: 'locked', submission: { isLate: false } });
		expect(await errorOf(await hand(OTHER_LINK))).toMatchObject({
			status: 409,
			code: 'submission_locked'
		});
		expect(await rows()).toEqual(before);
	});

	it.each([0, 1])('is closed %i ms after the deadline, and open once reopened', async (now) => {
		at(dueAt + now);
		await change({ isClosed: true });
		expect((await view()).state).toBe('closed');
		expect(await errorOf(await hand())).toMatchObject({ status: 409, code: 'assignment_closed' });
		expect(await rows()).toEqual([[], []]);
		await change({ isClosed: false });
		expect((await hand()).status).toBe(200);
	});

	it('follows a moved deadline without a write to the submission', async () => {
		at(dueAt - HOUR_MS / 2);
		await hand();
		const before = await rows();
		await moveDeadline(dueAt - HOUR_MS / 2 - 1);
		expect(await view()).toMatchObject({ state: 'late', submission: { isLate: true } });
		await moveDeadline(dueAt - HOUR_MS / 2);
		at(dueAt);
		expect(await view()).toMatchObject({ state: 'locked', submission: { isLate: false } });
		await moveDeadline(dueAt);
		expect(await view()).toMatchObject({ state: 'open', submission: { isLate: false } });
		expect(await rows()).toEqual(before);
		expect((await hand(OTHER_LINK)).status).toBe(200);
	});
});

describe('a group assignment', () => {
	beforeEach(() => assign('group'));

	it.each([0, 1])('refuses a student without a group %i ms after the deadline', async (now) => {
		at(dueAt + now);
		expect(await view()).toEqual({ state: 'ungrouped', group: null, submission: null });
		expect(await errorOf(await hand())).toMatchObject({ status: 409, code: 'group_required' });
		await change({ isClosed: true });
		expect((await view()).state).toBe('closed');
		expect(await errorOf(await hand())).toMatchObject({ status: 409, code: 'assignment_closed' });
		expect(await rows()).toEqual([[], []]);
	});

	it('shows one submission to every member, and none to another group', async () => {
		const removed = await createAccount('90000000003', 'student');
		const outsider = await createAccount('90000000004', 'student');
		for (const { id } of [removed, outsider]) await enroll(sectionId, id);
		for (const [name, { id }] of [
			['Zaki', student],
			['Budi', classmate]
		] as const) {
			await env.DB.prepare('update users set name = ? where id = ?').bind(name, id).run();
		}
		const first = await group('Kelompok 1', classmate, student, removed);
		await group('Kelompok 2', outsider);
		await env.DB.prepare(`update enrollments set status = 'removed' where student_id = ?`)
			.bind(removed.id)
			.run();
		await hand(LINK, classmate);
		const shown = await view(student);
		expect(shown).toEqual(await view(classmate));
		expect(shown.group).toEqual({
			id: first,
			name: 'Kelompok 1',
			members: [{ name: 'Zaki' }, { name: 'Budi' }]
		});
		expect(shown.submission).toMatchObject({
			submittedBy: { name: 'Budi' },
			items: [{ url: LINK }]
		});
		expect(JSON.stringify(shown)).not.toMatch(/9000000000/);
		expect((await view(outsider)).submission).toBeNull();
	});
});

describe('the address of the own submission', () => {
	beforeEach(() => assign('individual'));

	it('is for actively enrolled students of the Kelas only', async () => {
		const otherLecturer = await createAccount('dosen.dua', 'lecturer');
		const outsider = await createAccount('90000000005', 'student');
		const body = { revision: null, items: [{ url: LINK }] };
		const expected: [TestAccount, number, string][] = [
			[lecturer, 403, 'forbidden'],
			[otherLecturer, 404, 'section_not_found'],
			[outsider, 404, 'section_not_found'],
			[{ id: '', cookie: '' }, 401, 'unauthenticated']
		];
		for (const [account, status, code] of expected) {
			expect(await errorOf(await get(account))).toMatchObject({ status, code });
			expect(await errorOf(await put(body, account))).toMatchObject({ status, code });
		}
		const foreign = await put(body, student, { origin: 'https://contoh.id' });
		expect(await errorOf(foreign)).toMatchObject({ status: 403, code: 'cross_site_request' });
		expect((await put(body, student, { origin: ORIGIN })).status).toBe(200);
	});

	it('does not find an assignment of another Kelas', async () => {
		const ownSection = sectionId;
		sectionId = await createSampleSection(lecturer, '1B');
		await assign('individual');
		sectionId = ownSection;
		for (const id of [assignmentId, MISSING_ID]) {
			assignmentId = id;
			const missing = { status: 404, code: 'assignment_not_found' };
			expect(await errorOf(await get())).toMatchObject(missing);
			const response = await put({ revision: null, items: [{ url: LINK }] });
			expect(await errorOf(response)).toMatchObject(missing);
		}
		expect(await rows()).toEqual([[], []]);
	});

	it('shows nobody the work of a classmate', async () => {
		await hand(LINK, classmate);
		expect(await view(student)).toEqual({ state: 'open', group: null, submission: null });
	});

	it('refuses a body that breaks a rule and names the field', async () => {
		const fileId = await createFileRow(student);
		const url = LINK;
		const refused: [unknown, string, string][] = [
			[null, 'revision', 'required'],
			[{ items: [{ url }] }, 'revision', 'required'],
			[{ revision: '1', items: [{ url }] }, 'revision', 'invalid'],
			[{ revision: 1.5, items: [{ url }] }, 'revision', 'invalid'],
			[{ revision: null }, 'items', 'required'],
			[{ revision: null, items: [] }, 'items', 'required'],
			[{ revision: null, items: { url } }, 'items', 'required'],
			[{ revision: null, items: [{ url }, { url }, { url }, { url }] }, 'items', 'too_many'],
			[{ revision: null, items: [{ url }, {}] }, 'items.1', 'invalid'],
			[{ revision: null, items: [null] }, 'items.0', 'invalid'],
			[{ revision: null, items: [{ url, fileId }] }, 'items.0', 'invalid'],
			[{ revision: null, items: [{ fileId: '' }] }, 'items.0', 'invalid'],
			[{ revision: null, items: [{ fileId: 1 }] }, 'items.0', 'invalid'],
			[{ revision: null, items: [{ fileId }, { url }, { fileId }] }, 'items.2', 'duplicate'],
			...[
				'http://youtube.com/watch?v=abc',
				'https://vimeo.com/1',
				'https://youtube.com.contoh.id/watch',
				'https://youtube.com@contoh.id/watch'
			].map((link): [unknown, string, string] => [
				{ revision: null, items: [{ url: link }] },
				'items.0',
				'invalid'
			])
		];
		for (const [body, field, code] of refused) {
			const expected = { status: 422, code: 'validation_failed', fields: [{ field, code }] };
			expect(await errorOf(await put(body))).toEqual(expected);
		}
		expect(await rows()).toEqual([[], []]);
	});
});
