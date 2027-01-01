import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import {
	beforeNextBatch,
	createAccount,
	createAssessment,
	createParallelSection,
	createRecord,
	createSampleSection,
	enroll,
	holdBatches,
	insertRow,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Kind = 'individual' | 'group';

const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const LINKED = [409, 'assessment_linked'];
const SCORED = [409, 'assessment_scored'];

let lecturer: TestAccount;
let student: TestAccount;
let sectionA: string;
let sectionB: string;
let componentId: string;
let essay: string;
let quiz: string;

const path = (sectionId: string, assignmentId: string) =>
	`/api/sections/${sectionId}/assessment-links/${assignmentId}`;

function link(assignmentId: string, assessmentId: string, sectionId = sectionA, by = lecturer) {
	return send('PUT', path(sectionId, assignmentId), { assessmentId }, { cookie: by.cookie });
}

function unlink(assignmentId: string, sectionId = sectionA, { cookie } = lecturer) {
	return send('DELETE', path(sectionId, assignmentId), undefined, { cookie });
}

async function outcomeOf(response: Response) {
	if (response.status === 204) return [204];
	const { error } = await response.json<{ error?: { code: string } }>();
	return error ? [response.status, error.code] : [response.status];
}

async function links() {
	const { results } = await env.DB.prepare(
		'select assignment_id as assignmentId, assessment_id as assessmentId, section_id as sectionId from assessment_links'
	).all<{ assignmentId: string; assessmentId: string; sectionId: string }>();
	return results.map(
		({ assignmentId, assessmentId, sectionId }) => `${sectionId} ${assignmentId} ${assessmentId}`
	);
}

const row = (assignmentId: string, assessmentId: string, sectionId = sectionA) =>
	`${sectionId} ${assignmentId} ${assessmentId}`;

function assignment(kind: Kind = 'individual', sectionId = sectionA): Promise<string> {
	const body = { title: 'Esai', instructions: '', kind, attachmentFileIds: [] };
	const dueAt = '2030-01-01T00:00:00.000Z';
	return createRecord(`sections/${sectionId}/assignments`, { ...body, dueAt }, lecturer);
}

async function saveScheme(sectionId: string): Promise<string> {
	const body = {
		revision: null,
		components: [{ id: null, name: 'Tugas', weight: 10_000 }],
		rubricMinimums: [0, 2000, 4100, 6100, 8100],
		letterGrades: [{ name: 'E', minimum: 0 }]
	};
	const url = `/api/sections/${sectionId}/grading-scheme`;
	const response = await send('PUT', url, body, { cookie: lecturer.cookie });
	return (await response.json<SchemeView>()).scheme!.components[0]!.id;
}

function score(assessmentId: string, sectionId = sectionA) {
	return insertRow('scores', {
		assessment_id: assessmentId,
		section_id: sectionId,
		student_id: student.id,
		value: 0,
		updated_at: 0
	});
}

async function groupScore(assessmentId: string, assignmentId: string) {
	const id = crypto.randomUUID();
	await insertRow('assignment_groups', {
		id,
		assignment_id: assignmentId,
		name: 'Kelompok',
		name_key: id,
		created_at: 0,
		updated_at: 0
	});
	await insertRow('group_scores', {
		assessment_id: assessmentId,
		section_id: sectionA,
		group_id: id,
		value: 0,
		updated_at: 0
	});
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount('1001', 'student');
	sectionA = await createSampleSection(lecturer, '1A');
	sectionB = await createParallelSection(lecturer, sectionA);
	await enroll(sectionA, student.id);
	await enroll(sectionB, student.id);
	componentId = await saveScheme(sectionA);
	essay = await createAssessment(componentId, { name: 'Esai' });
	quiz = await createAssessment(componentId, { name: 'Kuis' });
});

afterEach(() => vi.restoreAllMocks());

describe('the link of an assignment', () => {
	it('is made, sent again, replaced and removed', async () => {
		const work = await assignment();

		const made = await link(work, essay);
		expect(made.status).toBe(200);
		expect(await made.json()).toEqual({ link: { assignmentId: work, assessmentId: essay } });
		expect((await link(work, essay)).status).toBe(200);
		expect(await links()).toEqual([row(work, essay)]);

		expect((await link(work, quiz)).status).toBe(200);
		expect(await links()).toEqual([row(work, quiz)]);

		expect(await outcomeOf(await unlink(work))).toEqual([204]);
		expect(await outcomeOf(await unlink(work))).toEqual([204]);
		expect(await links()).toEqual([]);
	});

	it('takes one assignment of each section per assessment', async () => {
		const first = await assignment();
		const second = await assignment();
		const inB = await assignment('individual', sectionB);
		await link(first, essay);

		expect(await outcomeOf(await link(second, essay))).toEqual(LINKED);
		expect((await link(inB, essay, sectionB)).status).toBe(200);
		expect((await links()).sort()).toEqual([row(first, essay), row(inB, essay, sectionB)].sort());
	});

	it('goes to one of two assignments sent for the same assessment at once', async () => {
		const works = [await assignment(), await assignment()];
		holdBatches(works.length);

		const answers = await Promise.all(works.map((work) => link(work, essay)));

		const outcomes = await Promise.all(answers.map(outcomeOf));
		expect(outcomes.sort()).toEqual([[200], LINKED]);
		expect(await links()).toHaveLength(1);
	});

	it('is refused for an assignment or an assessment of elsewhere, writing nothing', async () => {
		const work = await assignment();
		const inB = await assignment('individual', sectionB);
		const other = await createSampleSection(lecturer, '9Z');
		const foreign = await createAssessment(await saveScheme(other), { name: 'Lain' });
		await link(work, essay);
		const noAssignment = [404, 'assignment_not_found'];
		const noAssessment = [404, 'assessment_not_found'];

		for (const assignmentId of [inB, MISSING_ID]) {
			expect(await outcomeOf(await link(assignmentId, quiz))).toEqual(noAssignment);
			expect(await outcomeOf(await unlink(assignmentId))).toEqual(noAssignment);
		}
		for (const assessmentId of [foreign, MISSING_ID]) {
			expect(await outcomeOf(await link(work, assessmentId))).toEqual(noAssessment);
		}
		expect(await outcomeOf(await unlink(work, sectionB))).toEqual(noAssignment);
		expect(await links()).toEqual([row(work, essay)]);
	});

	it('needs an assessment id', async () => {
		const work = await assignment();
		for (const [body, code] of [
			[{}, 'required'],
			[{ assessmentId: 1 }, 'invalid']
		] as const) {
			const response = await send('PUT', path(sectionA, work), body, { cookie: lecturer.cookie });
			expect(await response.json()).toMatchObject({
				error: { status: 422, fields: [{ field: 'assessmentId', code }] }
			});
		}
	});

	it('is closed to students', async () => {
		const work = await assignment();
		const free = await assignment();
		await link(work, essay);

		expect((await link(free, quiz, sectionA, student)).status).toBe(403);
		expect((await unlink(work, sectionA, student)).status).toBe(403);
		expect(await links()).toEqual([row(work, essay)]);
	});

	it('takes no change from another site, on any of the four operations', async () => {
		const work = await assignment();
		const free = await assignment();
		await link(work, essay);
		const made = `/api/sections/${sectionA}/assessments`;
		const fields = { componentId, name: 'Baru', hasRubric: false, assignmentId: null };
		const headers = { cookie: lecturer.cookie, origin: 'https://other.example' };
		const changes = [
			['PUT', path(sectionA, free), { assessmentId: quiz }],
			['DELETE', path(sectionA, work), undefined],
			['POST', made, fields],
			['PATCH', `${made}/${essay}`, { name: 'Lain' }]
		] as const;

		for (const [method, url, body] of changes) {
			expect((await send(method, url, body, headers)).status, method).toBe(403);
		}
		expect(await links()).toEqual([row(work, essay)]);
		const names = await env.DB.prepare('select name from assessments order by name').all();
		expect(names.results).toEqual([{ name: 'Esai' }, { name: 'Kuis' }]);
	});
});

describe('a group assignment whose assessment has scores in the section', () => {
	it('is not linked to it', async () => {
		const work = await assignment('group');
		await score(essay);

		expect(await outcomeOf(await link(work, essay))).toEqual(SCORED);
		expect(await links()).toEqual([]);
	});

	it('is not unlinked or moved away, though the same link may be sent again', async () => {
		const work = await assignment('group');
		await link(work, essay);
		await groupScore(essay, work);

		expect(await outcomeOf(await unlink(work))).toEqual(SCORED);
		expect(await outcomeOf(await link(work, quiz))).toEqual(SCORED);
		expect((await link(work, essay)).status).toBe(200);
		expect(await links()).toEqual([row(work, essay)]);
	});

	it('is not moved to an assessment that has scores', async () => {
		const work = await assignment('group');
		await link(work, essay);
		await score(quiz);

		expect(await outcomeOf(await link(work, quiz))).toEqual(SCORED);
		expect(await links()).toEqual([row(work, essay)]);
	});

	it('is free again where only the parallel section has scores', async () => {
		const work = await assignment('group');
		await score(essay, sectionB);
		await score(quiz, sectionB);

		expect((await link(work, essay)).status).toBe(200);
		expect((await link(work, quiz)).status).toBe(200);
		expect(await outcomeOf(await unlink(work))).toEqual([204]);
	});

	it('leaves an individual assignment free to change', async () => {
		const work = await assignment();
		await score(essay);
		await score(quiz);

		expect((await link(work, essay)).status).toBe(200);
		expect((await link(work, quiz)).status).toBe(200);
		expect(await outcomeOf(await unlink(work))).toEqual([204]);
	});

	it('is not linked when a score arrives between the read and the write', async () => {
		const work = await assignment('group');
		beforeNextBatch(() => score(essay));

		expect(await outcomeOf(await link(work, essay))).toEqual(SCORED);
		expect(await links()).toEqual([]);
	});

	it('keeps its link when a score arrives between the read and the write', async () => {
		const work = await assignment('group');
		await link(work, essay);

		beforeNextBatch(() => score(essay));
		expect(await outcomeOf(await unlink(work))).toEqual(SCORED);
		vi.restoreAllMocks();
		await env.DB.prepare('delete from scores').run();
		beforeNextBatch(() => score(essay));
		expect(await outcomeOf(await link(work, quiz))).toEqual(SCORED);

		expect(await links()).toEqual([row(work, essay)]);
	});
});
