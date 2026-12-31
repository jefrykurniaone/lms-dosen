import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNUSED_FILE_TTL_MS } from '#lib/server/file-store.ts';
import type { OwnSubmission, SentItem } from '#lib/server/submissions.ts';
import {
	createAccount,
	createRecord,
	createSampleFile,
	createSampleSection,
	enroll,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Step = () => Promise<unknown>;
type Kind = 'individual' | 'group';

const LINK = 'https://youtu.be/abc';
const HOUR_MS = 60 * 60 * 1000;

let lecturer: TestAccount;
let student: TestAccount;
let classmate: TestAccount;
let sectionId: string;
let assignmentId: string;
let ownGroup: string;
let otherGroup: string;
let fileId: string;
let dueAt: number;

const base = () => `/api/sections/${sectionId}/assignments/${assignmentId}`;
const asLecturer = (method: string, path: string, body?: unknown) =>
	send(method, `${base()}${path}`, body, { cookie: lecturer.cookie });
const change = (body: object) => asLecturer('PATCH', '', body);
const place = (groupId: string, { id } = student) =>
	asLecturer('PUT', `/group-memberships/${id}`, { groupId });
const run = (query: string, ...values: unknown[]) =>
	env.DB.prepare(query)
		.bind(...values)
		.run();

async function view(account = student): Promise<OwnSubmission> {
	const path = `${base()}/submissions/mine`;
	return (await send('GET', path, undefined, { cookie: account.cookie })).json();
}

function put(revision: number | null, items: SentItem[], account = student) {
	const path = `${base()}/submissions/mine`;
	return send('PUT', path, { revision, items }, { cookie: account.cookie });
}

async function outcomeOf(response: Response) {
	const body = await response.json<{ error?: { code: string } }>();
	return [response.status, body.error?.code];
}

function beforeWrite(step: Step) {
	const batch = env.DB.batch.bind(env.DB);
	vi.spyOn(env.DB, 'batch').mockImplementationOnce(async (statements) => {
		await step();
		return batch(statements);
	});
}

function afterWrite(step: Step) {
	const batch = env.DB.batch.bind(env.DB);
	vi.spyOn(env.DB, 'batch').mockImplementationOnce(async (statements) => {
		const answers = await batch(statements);
		await step();
		return answers;
	});
}

function writeTogether(count: number) {
	const batch = env.DB.batch.bind(env.DB);
	const all = Promise.withResolvers<void>();
	let arrived = 0;
	const spy = vi.spyOn(env.DB, 'batch');
	for (let call = 0; call < count; call += 1) {
		spy.mockImplementationOnce(async (statements) => {
			arrived += 1;
			if (arrived === count) all.resolve();
			await all.promise;
			return batch(statements);
		});
	}
}

async function snapshot() {
	const read = async (query: string) => (await env.DB.prepare(query).all()).results;
	return {
		submissions: await read('select * from submissions order by id'),
		items: await read('select * from submission_items order by submission_id, position'),
		files: await read('select id, state from files order by id'),
		keys: (await env.FILES.list()).objects.map(({ key }) => key)
	};
}

function stateOf(id: string) {
	return env.DB.prepare('select state from files where id = ?').bind(id).first('state');
}

async function assign(kind: Kind) {
	const body = { title: 'Tugas', instructions: '', kind, attachmentFileIds: [] };
	const sent = { ...body, dueAt: new Date(dueAt).toISOString() };
	assignmentId = await createRecord(`sections/${sectionId}/assignments`, sent, lecturer);
	if (kind === 'individual') return;
	const groupIds = ['Kelompok 1', 'Kelompok 2'].map(async (name) => {
		const response = await asLecturer('POST', '/groups', { name });
		return (await response.json<{ group: { id: string } }>()).group.id;
	});
	[ownGroup = '', otherGroup = ''] = await Promise.all(groupIds);
	for (const member of [student, classmate]) await place(ownGroup, member);
}

const upload = (account = student) => createSampleFile(account, sectionId);

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	dueAt = Date.now() + HOUR_MS;
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount('90000000001', 'student');
	classmate = await createAccount('90000000002', 'student');
	sectionId = await createSampleSection(lecturer);
	for (const { id } of [student, classmate]) await enroll(sectionId, id);
	fileId = await upload();
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const close = () => change({ isClosed: true });
const remove = () =>
	run(`update enrollments set status = 'removed' where student_id = ?`, student.id);
const CHANGES: [string, Kind, Step, number, string][] = [
	['closes', 'individual', close, 409, 'assignment_closed'],
	['closes', 'group', close, 409, 'assignment_closed'],
	['loses the student', 'individual', remove, 404, 'section_not_found'],
	['loses the student', 'group', remove, 404, 'section_not_found'],
	['moves the student', 'group', () => place(otherGroup), 409, 'submission_changed'],
	[
		'takes the student out of the group',
		'group',
		() => asLecturer('DELETE', `/group-memberships/${student.id}`),
		409,
		'group_required'
	]
];

describe.each(CHANGES)(
	'an assignment that %s (%s) between the read and the write',
	(_name, kind, step, status, code) => {
		beforeEach(() => assign(kind));

		it.each([false, true])('takes no submission, replacing one: %s', async (isReplacing) => {
			if (isReplacing) await put(null, [{ fileId: await upload() }]);
			const { submission } = await view();
			const before = await snapshot();
			beforeWrite(step);

			const response = await put(submission?.revision ?? null, [{ fileId }]);

			expect(await outcomeOf(response)).toEqual([status, code]);
			expect(await snapshot()).toEqual(before);
		});
	}
);

describe('a deadline that moves between the read and the write', () => {
	it.each<Kind>(['individual', 'group'])('locks work handed in on time (%s)', async (kind) => {
		await assign(kind);
		await put(null, [{ url: LINK }]);
		const { submission } = await view();
		const before = await snapshot();
		const handedIn = Date.now();
		vi.setSystemTime(handedIn + HOUR_MS / 2);
		beforeWrite(() => change({ dueAt: new Date(handedIn).toISOString() }));

		const response = await put(submission!.revision, [{ fileId }]);

		expect(await outcomeOf(response)).toEqual([409, 'submission_locked']);
		expect(await snapshot()).toEqual(before);
	});

	it('makes a first submission late', async () => {
		await assign('individual');
		const earlier = new Date(Date.now() - 1).toISOString();
		beforeWrite(() => change({ dueAt: earlier }));
		const response = await put(null, [{ fileId }]);
		expect(await response.json()).toMatchObject({ state: 'late', submission: { isLate: true } });
	});
});

describe('a kind that changes between the read and the write', () => {
	it.each<[Kind, Kind, string]>([
		['individual', 'group', 'group_required'],
		['group', 'individual', 'submission_changed']
	])('takes no submission from %s to %s', async (from, to, code) => {
		await assign(from);
		beforeWrite(() => change({ kind: to }));
		expect(await outcomeOf(await put(null, [{ fileId }]))).toEqual([409, code]);
		expect(await snapshot()).toMatchObject({ submissions: [], items: [] });
	});
});

describe('a change right after the write', () => {
	it('leaves the submission standing', async () => {
		await assign('group');
		afterWrite(close);
		const response = await put(null, [{ fileId }]);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ state: 'closed', submission: { items: [{}] } });
		expect(await stateOf(fileId)).toBe('attached');
	});
});

describe('two submissions at the same moment', () => {
	it.each([
		['two members send a first one', false, () => classmate],
		['two members replace one', true, () => classmate],
		['one student sends a first one twice', false, () => student],
		['one student replaces one twice', true, () => student]
	])('keep exactly one whole when %s', async (_name, isReplacing, second) => {
		await assign('group');
		const kept = await upload();
		if (isReplacing) await put(null, [{ fileId: kept }]);
		const { submission } = await view();
		const revision = submission?.revision ?? null;
		const other = await upload(second());
		writeTogether(2);

		const responses = await Promise.all([
			put(revision, [{ fileId }, { url: LINK }]),
			put(revision, [{ fileId: other }], second())
		]);

		const outcomes = await Promise.all(responses.map(outcomeOf));
		expect(outcomes.toSorted()).toEqual([
			[200, undefined],
			[409, 'submission_changed']
		]);
		const [won, lost] = responses[0].ok ? [fileId, other] : [other, fileId];
		const items = responses[0].ok
			? [{ file: { id: won } }, { url: LINK }]
			: [{ file: { id: won } }];
		expect((await view()).submission).toMatchObject({ items });
		expect((await view()).submission?.items).toHaveLength(items.length);
		expect([await stateOf(won), await stateOf(lost)]).toEqual(['attached', 'stored']);
		if (isReplacing) expect(await stateOf(kept)).toBeNull();

		vi.setSystemTime(Date.now() + UNUSED_FILE_TTL_MS + 1);
		await upload();
		expect([await stateOf(won), await stateOf(lost)]).toEqual(['attached', null]);
		expect(await env.FILES.head(lost)).toBeNull();
	});

	it('use one upload for one assignment only', async () => {
		await assign('individual');
		const first = assignmentId;
		await assign('individual');
		const address = (id: string) => `/api/sections/${sectionId}/assignments/${id}/submissions/mine`;
		writeTogether(2);
		const responses = await Promise.all(
			[first, assignmentId].map((id) =>
				send(
					'PUT',
					address(id),
					{ revision: null, items: [{ fileId }] },
					{ cookie: student.cookie }
				)
			)
		);
		expect(responses.map(({ status }) => status).toSorted()).toEqual([200, 422]);
		expect((await snapshot()).items).toHaveLength(1);
	});
});

describe('a file that disappears between the read and the write', () => {
	it('is refused, and the old submission stays', async () => {
		await assign('individual');
		await put(null, [{ url: LINK }]);
		const { submission } = await view();
		beforeWrite(() => run(`update files set state = 'deleting' where id = ?`, fileId));
		const response = await put(submission!.revision, [{ fileId }]);
		expect(await outcomeOf(response)).toEqual([422, 'validation_failed']);
		expect(await view()).toMatchObject({ submission });
	});
});
