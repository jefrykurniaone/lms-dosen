import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import type { StatusList } from '#lib/server/submission-status.ts';
import type { OwnSubmission, SentItem } from '#lib/server/submissions.ts';
import {
	beforeNextBatch,
	createAccount,
	createAssessment,
	createParallelSection,
	createRecord,
	createSampleFile,
	createSampleSection,
	enroll,
	insertRow,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Kind = 'individual' | 'group';
type Moment = 'nothing' | 'on time' | 'late';
type Score = { assessmentId?: string; section?: string; value?: number };

const KINDS: Kind[] = ['individual', 'group'];
const LINK = 'https://youtu.be/abc';
const HOUR_MS = 60 * 60 * 1000;
const VALUE = 8250;
const GRADED = [409, 'submission_graded'];
const CHANGED = [409, 'submission_changed'];
const REFUSALS: Record<string, unknown[]> = {
	locked: [409, 'submission_locked'],
	graded: GRADED
};

let lecturer: TestAccount;
let student: TestAccount;
let classmate: TestAccount;
let sectionId: string;
let parallelId: string;
let assignmentId: string;
let essay: string;
let quiz: string;
let ownGroup: string;
let otherGroup: string;
let dueAt: number;

const base = () => `/api/sections/${sectionId}/assignments/${assignmentId}`;
const asLecturer = (method: string, path: string, body?: unknown) =>
	send(method, `${base()}${path}`, body, { cookie: lecturer.cookie });
const place = (groupId: string, { id } = student) =>
	asLecturer('PUT', `/group-memberships/${id}`, { groupId });
const get = () => send('GET', `${base()}/submissions/mine`, undefined, { cookie: student.cookie });
const view = async (): Promise<OwnSubmission> => (await get()).json();
const upload = () => createSampleFile(student, sectionId);

function put(revision: number | null, items: SentItem[], seen: object = {}) {
	const body = { revision, items, ...seen };
	return send('PUT', `${base()}/submissions/mine`, body, { cookie: student.cookie });
}

async function hand(items: SentItem[] = [{ url: LINK }]) {
	return put((await view()).submission?.revision ?? null, items);
}

async function outcomeOf(response: Response) {
	const body = await response.json<{ error?: { code: string } }>();
	return [response.status, body.error?.code];
}

async function snapshot() {
	const read = async (query: string) => (await env.DB.prepare(query).all()).results;
	return {
		submissions: await read('select * from submissions order by id'),
		items: await read('select * from submission_items order by submission_id, position'),
		files: await read('select id, state from files order by id')
	};
}

async function group(name: string): Promise<string> {
	const response = await asLecturer('POST', '/groups', { name });
	return (await response.json<{ group: { id: string } }>()).group.id;
}

async function assign(kind: Kind) {
	const body = { title: 'Tugas', instructions: '', kind, attachmentFileIds: [] };
	const sent = { ...body, dueAt: new Date(dueAt).toISOString() };
	assignmentId = await createRecord(`sections/${sectionId}/assignments`, sent, lecturer);
	const link = { assessment_id: essay, section_id: sectionId, assignment_id: assignmentId };
	await insertRow('assessment_links', link);
	if (kind === 'individual') return;
	ownGroup = await group('Kelompok 1');
	otherGroup = await group('Kelompok 2');
	await place(ownGroup);
}

function score({ assessmentId = essay, section = sectionId, value = VALUE }: Score = {}, of = '') {
	const row = { assessment_id: assessmentId, section_id: section, value, updated_at: Date.now() };
	return insertRow('scores', { ...row, student_id: of || student.id });
}

function scoreGroup(groupId = ownGroup, value = VALUE) {
	const row = { assessment_id: essay, section_id: sectionId, value, updated_at: Date.now() };
	return insertRow('group_scores', { ...row, group_id: groupId });
}

const grade = (kind: Kind, value = VALUE) =>
	kind === 'group' ? scoreGroup(ownGroup, value) : score({ value });
const clearScores = () =>
	env.DB.batch([env.DB.prepare('delete from scores'), env.DB.prepare('delete from group_scores')]);

async function handInAt(moment: Moment) {
	if (moment === 'nothing') return;
	vi.setSystemTime(moment === 'late' ? dueAt + 1 : dueAt);
	expect((await hand()).status).toBe(200);
}

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	dueAt = Date.now() + HOUR_MS;
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount('90000000001', 'student');
	classmate = await createAccount('90000000002', 'student');
	sectionId = await createSampleSection(lecturer);
	parallelId = await createParallelSection(lecturer, sectionId);
	for (const { id } of [student, classmate]) await enroll(sectionId, id);
	await enroll(parallelId, student.id);
	const scheme = {
		revision: null,
		components: [{ id: null, name: 'Tugas', weight: 10_000 }],
		rubricMinimums: [0, 2000, 4100, 6100, 8100],
		letterGrades: [{ name: 'E', minimum: 0 }]
	};
	const path = `/api/sections/${sectionId}/grading-scheme`;
	const response = await send('PUT', path, scheme, { cookie: lecturer.cookie });
	const componentId = (await response.json<SchemeView>()).scheme!.components[0]!.id;
	essay = await createAssessment(componentId, { name: 'Esai' });
	quiz = await createAssessment(componentId, { name: 'Kuis' });
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe.each(KINDS)('an answer to an assignment (%s)', (kind) => {
	beforeEach(() => assign(kind));

	it.each<[string, number, Moment, boolean]>([
		['open', 0, 'nothing', false],
		['open', 0, 'nothing', true],
		['open', 0, 'on time', true],
		['late', 1, 'nothing', false],
		['graded', 1, 'nothing', true],
		['locked', 1, 'on time', false],
		['locked', 1, 'on time', true],
		['late', 1, 'late', false],
		['graded', 1, 'late', true]
	])('is %s %i ms after the deadline, handed in: %s, graded: %s', async (...row) => {
		const [state, delay, moment, isGraded] = row;
		await handInAt(moment);
		if (isGraded) await grade(kind);
		vi.setSystemTime(dueAt + delay);
		const before = await snapshot();
		expect(await view()).toMatchObject({ state });

		const outcome = await outcomeOf(await hand([{ fileId: await upload() }]));

		expect(outcome).toEqual(REFUSALS[state] ?? [200, undefined]);
		const { submissions, items } = await snapshot();
		if (outcome[0] === 200) expect(items).toMatchObject([{ url: null }]);
		else expect([submissions, items]).toEqual([before.submissions, before.items]);
	});

	it('stays refused after a 0 without work, until the score is cleared', async () => {
		vi.setSystemTime(dueAt + 1);
		await grade(kind, 0);
		expect(await outcomeOf(await hand())).toEqual(GRADED);
		await clearScores();
		expect(await view()).toMatchObject({ state: 'late', submission: null });
		expect((await hand()).status).toBe(200);
	});

	it('is closed rather than graded', async () => {
		await grade(kind);
		await asLecturer('PATCH', '', { isClosed: true });
		vi.setSystemTime(dueAt + 1);
		expect(await view()).toMatchObject({ state: 'closed' });
		expect(await outcomeOf(await hand())).toEqual([409, 'assignment_closed']);
	});

	it.each<Moment>(['nothing', 'late'])(
		'is refused when a score arrives between the read and the write, over %s',
		async (moment) => {
			await handInAt(moment);
			vi.setSystemTime(dueAt + 1);
			const { submission } = await view();
			const fileId = await upload();
			const before = await snapshot();
			expect(before.files).toEqual([{ id: fileId, state: 'stored' }]);
			beforeNextBatch(() => grade(kind));

			const response = await put(submission?.revision ?? null, [{ fileId }]);

			expect(await outcomeOf(response)).toEqual(GRADED);
			expect(await snapshot()).toEqual(before);
		}
	);

	it('says nothing about a score, except that graded work is final', async () => {
		await handInAt('on time');
		const open = await (await get()).text();
		await grade(kind);
		expect(await (await get()).text()).toBe(open);
		const submission = {
			revision: expect.any(Number) as number,
			submittedAt: new Date(dueAt).toISOString(),
			isLate: false,
			submittedBy: { name: 'Nama 90000000001' },
			items: [{ url: LINK }]
		};
		const members = [{ name: 'Nama 90000000001' }];
		const ofGroup = kind === 'group' ? { id: ownGroup, name: 'Kelompok 1', members } : null;
		const answer = { state: 'open', group: ofGroup, submission };
		expect(await (await hand()).json()).toEqual(answer);
		await env.DB.prepare('update submissions set submitted_at = submitted_at + 1').run();
		vi.setSystemTime(dueAt + 1);
		const late = { ...submission, submittedAt: new Date(dueAt + 1).toISOString(), isLate: true };
		expect(await view()).toEqual({ ...answer, state: 'graded', submission: late });
		const message = 'Graded work takes no submission after the deadline';
		const error = { code: GRADED[1], message, status: 409, fields: [] };
		expect(await (await hand()).json()).toEqual({ error });
	});

	it('is marked for the lecturer once it is newer than its score', async () => {
		const isMarked = async () => {
			const list = await (await asLecturer('GET', '/submissions')).json<StatusList>();
			return list.submissions.map(({ isChangedAfterGrading }) => isChangedAfterGrading);
		};
		await handInAt('on time');
		expect(await isMarked()).toEqual([false, false]);
		await grade(kind);
		expect(await isMarked()).toEqual([false, false]);
		await env.DB.prepare('update submissions set submitted_at = submitted_at + 1').run();
		expect(await isMarked()).toEqual([true, false]);
		await clearScores();
		expect(await isMarked()).toEqual([false, false]);
		vi.setSystemTime(dueAt - 1);
		await score(kind === 'group' ? {} : { assessmentId: quiz });
		await score({ section: parallelId });
		expect(await isMarked()).toEqual([false, false]);
	});
});

describe('a score that is not of this answer', () => {
	it.each<[string, Kind, () => Promise<void>]>([
		['of a parallel section', 'individual', () => score({ section: parallelId })],
		['of another assessment', 'individual', () => score({ assessmentId: quiz })],
		['of another student', 'individual', () => score({}, classmate.id)],
		['of another group', 'group', () => scoreGroup(otherGroup)],
		['that overrides the one of the group', 'group', () => score()]
	])('locks nothing: %s', async (_name, kind, step) => {
		await assign(kind);
		await step();
		vi.setSystemTime(dueAt + 1);
		expect(await view()).toMatchObject({ state: 'late' });
		expect((await hand()).status).toBe(200);
	});
});

describe('the group that the sender has seen', () => {
	it('holds the work of a moved student until it is sent for the new group', async () => {
		await assign('group');
		const items = [{ fileId: await upload() }, { url: LINK }];
		await place(otherGroup);
		const before = await snapshot();
		for (const groupId of [ownGroup, null]) {
			expect(await outcomeOf(await put(null, items, { groupId }))).toEqual(CHANGED);
		}
		expect(await snapshot()).toEqual(before);
		expect((await put(null, items, { groupId: otherGroup })).status).toBe(200);
		expect((await snapshot()).submissions).toMatchObject([{ group_id: otherGroup }]);
	});

	it('may be left out', async () => {
		await assign('group');
		expect((await put(null, [{ url: LINK }])).status).toBe(200);
	});

	it('is null for an individual assignment, and a malformed one is refused', async () => {
		await assign('individual');
		const items = [{ url: LINK }];
		const error = { status: 422, fields: [{ field: 'groupId', code: 'invalid' }] };
		expect(await outcomeOf(await put(null, items, { groupId: 'lain' }))).toEqual(CHANGED);
		for (const groupId of ['', 5, {}]) {
			expect(await (await put(null, items, { groupId })).json()).toMatchObject({ error });
		}
		expect((await put(null, items, { groupId: null })).status).toBe(200);
	});
});
