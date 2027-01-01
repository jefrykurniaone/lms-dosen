import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import {
	beforeNextBatch,
	createAccount,
	createParallelSection,
	createRecord,
	createSampleSection,
	enroll,
	ORIGIN,
	send,
	type Row,
	type TestAccount
} from '../../../test/setup.ts';

type Snapshot = Record<string, Row[]>;
type Doomed = { id: string; assignmentId: string };

const DUE = '2090-01-05T16:59:59.999Z';
const SCORES_OF_ONE = 3;
const CHANGED = { status: 409, code: 'scores_changed' };
const PUBLISHED = { status: 409, code: 'assessment_published' };

let lecturer: TestAccount;
let sectionA: string;
let sectionB: string;
let componentId: string;

function call(method: string, path: string, body?: unknown, { cookie } = lecturer) {
	return send(method, `/api/sections/${path}`, body, { cookie });
}

async function ok(method: string, path: string, body?: unknown): Promise<void> {
	const response = await call(method, path, body);
	expect(response.ok, `${method} ${path}`).toBe(true);
}

function remove(id: string, count: number | string | null, account = lecturer, headers = {}) {
	const query = count === null ? '' : `?scoreCount=${count}`;
	const path = `/api/sections/${sectionA}/assessments/${id}${query}`;
	return send('DELETE', path, undefined, { cookie: account.cookie, ...headers });
}

async function errorOf(response: Response) {
	const { error } = await response.json<{ error: { code: string; fields: unknown[] } }>();
	return { status: response.status, code: error.code, fields: error.fields };
}

async function saveScheme(sectionId: string): Promise<string> {
	const response = await call('PUT', `${sectionId}/grading-scheme`, {
		revision: null,
		components: [{ id: null, name: 'Tugas', weight: 10000 }],
		rubricMinimums: [0, 2000, 4100, 6100, 8100],
		letterGrades: [{ name: 'A', minimum: 0 }]
	});
	const { scheme } = await response.json<SchemeView>();
	return String(scheme?.components[0]?.id);
}

async function addStudent(sectionId: string): Promise<string> {
	const { id } = await createAccount(crypto.randomUUID(), 'student');
	await enroll(sectionId, id);
	return id;
}

function createAssessment(name: string, assignmentId: string | null = null): Promise<string> {
	const body = { componentId, name, hasRubric: false, assignmentId };
	return createRecord(`sections/${sectionA}/assessments`, body, lecturer);
}

function score(id: string, sectionId: string, studentId: string, value: number | null) {
	const path = `${sectionId}/assessments/${id}/scores/${studentId}`;
	return ok('PUT', path, { value, groupId: null });
}

function groupScore(id: string, groupId: string, value: number) {
	return ok('PUT', `${sectionA}/assessments/${id}/group-scores/${groupId}`, { value });
}

async function publish(id: string, isPublished = true): Promise<void> {
	await ok('PATCH', `${sectionA}/assessments/${id}`, { isPublished });
}

function assign(kind: 'individual' | 'group'): Promise<string> {
	const body = { title: 'Tugas', instructions: '', kind, attachmentFileIds: [], dueAt: DUE };
	return createRecord(`sections/${sectionA}/assignments`, body, lecturer);
}

async function build(name: string): Promise<Doomed> {
	const assignmentId = await assign('group');
	const groups = `sections/${sectionA}/assignments/${assignmentId}/groups`;
	const groupId = await createRecord(groups, { name: 'Kelompok 1' }, lecturer);
	const member = await addStudent(sectionA);
	const path = `${sectionA}/assignments/${assignmentId}/group-memberships/${member}`;
	await ok('PUT', path, { groupId });
	const id = await createAssessment(name, assignmentId);
	const alone = await addStudent(sectionA);
	const parallel = await addStudent(sectionB);
	await groupScore(id, groupId, 7000);
	await score(id, sectionA, alone, 8000);
	await score(id, sectionB, parallel, 9000);
	return { id, assignmentId };
}

const late = () => addStudent(sectionB);

async function snapshot(): Promise<Snapshot> {
	const read = async (query: string) => (await env.DB.prepare(query).all<Row>()).results;
	return {
		assessments: await read('select * from assessments order by id'),
		links: await read('select * from assessment_links order by assignment_id'),
		scores: await read('select * from scores order by assessment_id, student_id'),
		groupScores: await read('select * from group_scores order by assessment_id, group_id'),
		changes: await read('select * from score_changes order by id'),
		assignments: await read('select * from assignments order by id'),
		groups: await read('select * from assignment_groups order by id'),
		members: await read('select * from assignment_group_members order by student_id')
	};
}

function without(before: Snapshot, id: string): Snapshot {
	const isKept = (row: Row) => row.assessment_id !== id;
	return {
		...before,
		assessments: before.assessments!.filter((row) => row.id !== id),
		links: before.links!.filter(isKept),
		scores: before.scores!.filter(isKept),
		groupScores: before.groupScores!.filter(isKept),
		changes: before.changes!.filter(isKept)
	};
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionA = await createSampleSection(lecturer);
	sectionB = await createParallelSection(lecturer, sectionA);
	componentId = await saveScheme(sectionA);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('deleting an assessment', () => {
	it('removes its scores, history and link in every parallel Kelas, and nothing else', async () => {
		await build('Esai');
		const doomed = await build('Makalah');
		const before = await snapshot();
		expect(without(before, doomed.id).changes!.length).toBeGreaterThan(0);

		const response = await remove(doomed.id, SCORES_OF_ONE);

		expect(response.status).toBe(204);
		expect(await snapshot()).toEqual(without(before, doomed.id));
	});

	it('counts the scores of students who were removed from the Kelas', async () => {
		const doomed = await build('Esai');
		await env.DB.prepare("update enrollments set status = 'removed'").run();

		expect(await errorOf(await remove(doomed.id, 0))).toMatchObject(CHANGED);
		expect((await remove(doomed.id, SCORES_OF_ONE)).status).toBe(204);
		expect((await snapshot()).changes).toEqual([]);
	});

	it('removes the history of scores that were all emptied again', async () => {
		const id = await createAssessment('Kuis');
		const student = await addStudent(sectionB);
		await score(id, sectionB, student, 5000);
		await score(id, sectionB, student, null);
		expect((await snapshot()).changes).toHaveLength(2);

		expect((await remove(id, 0)).status).toBe(204);
		expect(Object.values(await snapshot()).flat()).toEqual([]);
		expect(await errorOf(await remove(id, 0))).toMatchObject({ code: 'assessment_not_found' });
	});
});

describe('a deletion that is refused', () => {
	let doomed: Doomed;

	beforeEach(async () => {
		await build('Esai');
		doomed = await build('Makalah');
	});

	it.each([0, 1, SCORES_OF_ONE - 1, SCORES_OF_ONE + 1])(
		'removes no row when %i scores are sent for 3',
		async (sent) => {
			const before = await snapshot();

			expect(await errorOf(await remove(doomed.id, sent))).toMatchObject(CHANGED);
			expect(await snapshot()).toEqual(before);
		}
	);

	it.each([
		['a score of a parallel Kelas', async () => score(doomed.id, sectionB, await late(), 100)],
		['a group score', () => lateGroupScore()]
	])('removes no row when %s arrives just before the write', async (_, arrive) => {
		let before: Snapshot | undefined;
		beforeNextBatch(async () => {
			await arrive();
			before = await snapshot();
		});

		expect(await errorOf(await remove(doomed.id, SCORES_OF_ONE))).toMatchObject(CHANGED);
		expect(await snapshot()).toEqual(before);
		expect((await remove(doomed.id, SCORES_OF_ONE + 1)).status).toBe(204);
	});

	it('removes no row when it is published just before the write', async () => {
		let before: Snapshot | undefined;
		beforeNextBatch(async () => {
			await publish(doomed.id);
			before = await snapshot();
		});

		expect(await errorOf(await remove(doomed.id, SCORES_OF_ONE))).toMatchObject(PUBLISHED);
		expect(await snapshot()).toEqual(before);
	});

	it('keeps a published assessment until it is withdrawn', async () => {
		await publish(doomed.id);
		const before = await snapshot();

		expect(await errorOf(await remove(doomed.id, SCORES_OF_ONE))).toMatchObject(PUBLISHED);
		expect(await snapshot()).toEqual(before);

		await publish(doomed.id, false);
		expect((await remove(doomed.id, SCORES_OF_ONE)).status).toBe(204);
	});

	async function lateGroupScore(): Promise<void> {
		const groups = `sections/${sectionA}/assignments/${doomed.assignmentId}/groups`;
		const groupId = await createRecord(groups, { name: 'Kelompok 2' }, lecturer);
		await groupScore(doomed.id, groupId, 6000);
	}

	it('keeps a published assessment that has a link and no score', async () => {
		const id = await createAssessment('Kuis', await assign('individual'));
		await publish(id);
		const before = await snapshot();

		expect(await errorOf(await remove(id, 0))).toMatchObject(PUBLISHED);
		expect(await snapshot()).toEqual(before);
	});
});

describe('who may delete an assessment', () => {
	let id: string;

	beforeEach(async () => {
		id = await createAssessment('Kuis');
		await score(id, sectionA, await addStudent(sectionA), 5000);
	});

	it('refuses a student, another lecturer, a visitor and another site', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const student = await createAccount('90000000001', 'student');
		await enroll(sectionA, student.id);
		const before = await snapshot();
		const visitor = { id: '', cookie: '' };
		const elsewhere = { origin: `${ORIGIN}.invalid` };

		expect((await remove(id, 1, student)).status).toBe(403);
		expect((await remove(id, 1, other)).status).toBe(404);
		expect((await remove(id, 1, visitor)).status).toBe(401);
		expect((await remove(id, 1, lecturer, elsewhere)).status).toBe(403);
		expect(await snapshot()).toEqual(before);
	});

	it('does not find it from a Kelas with another scheme', async () => {
		const before = await snapshot();
		sectionA = await createSampleSection(lecturer, '1C');

		expect(await errorOf(await remove(id, 1))).toMatchObject({
			status: 404,
			code: 'assessment_not_found'
		});
		expect(await snapshot()).toEqual(before);
	});

	it.each([
		[null, 'required'],
		['-1', 'invalid'],
		['1.5', 'invalid']
	])('refuses the count %j', async (sent, code) => {
		const before = await snapshot();

		expect(await errorOf(await remove(id, sent))).toEqual({
			status: 422,
			code: 'validation_failed',
			fields: [{ field: 'scoreCount', code }]
		});
		expect(await snapshot()).toEqual(before);
	});
});
