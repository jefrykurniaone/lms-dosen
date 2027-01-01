import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnrollmentStatus } from '#lib/server/db/schema.ts';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import {
	createAccount,
	createAssessment,
	createParallelSection,
	createSampleSection,
	enroll,
	insertRow,
	send,
	type Row,
	type TestAccount
} from '../../../test/setup.ts';

const TIMES = { created_at: 0, updated_at: 0 };
const PROJECT = 'proyek';
const QUIZ = 'kuis';
const FIRST = 'kelompok-1';
const SECOND = 'kelompok-2';

let lecturer: TestAccount;
let sectionId: string;

async function saveScheme(id: string): Promise<string> {
	const body = {
		revision: null,
		components: [{ id: null, name: 'Tugas', weight: 10_000 }],
		rubricMinimums: [0, 2000, 4100, 6100, 8100],
		letterGrades: [{ name: 'E', minimum: 0 }]
	};
	const path = `/api/sections/${id}/grading-scheme`;
	const response = await send('PUT', path, body, { cookie: lecturer.cookie });
	return (await response.json<SchemeView>()).scheme!.components[0]!.id;
}

async function addStudent(id: string, status: EnrollmentStatus = 'active', section = sectionId) {
	const account = { id, name: `Nama ${id}`, email: `${id}@lms.example`, username: id };
	await insertRow('users', { ...account, role: 'student', ...TIMES });
	await enroll(section, id, status);
}

async function addGroups(assignment_id: string, groups: Record<string, string[]>) {
	for (const [id, members] of Object.entries(groups)) {
		await insertRow('assignment_groups', { id, assignment_id, name: id, name_key: id, ...TIMES });
		for (const student_id of members) {
			await insertRow('assignment_group_members', { assignment_id, student_id, group_id: id });
		}
	}
}

async function link(assessment_id: string, id: string, kind = 'group', section_id = sectionId) {
	const row = { id, section_id, title: id, instructions: '', kind, due_at: 0, ...TIMES };
	await insertRow('assignments', row);
	await insertRow('assessment_links', { assessment_id, section_id, assignment_id: id });
}

const put = (path: string, body: unknown) =>
	send('PUT', `/api/sections/${sectionId}/assessments/${path}`, body, { cookie: lecturer.cookie });
const type = (value: unknown, id = 'a', groupId: unknown = FIRST, assessmentId = PROJECT) =>
	put(`${assessmentId}/scores/${id}`, { value, groupId });
const typeGroup = (value: unknown, groupId = FIRST, assessmentId = PROJECT) =>
	put(`${assessmentId}/group-scores/${groupId}`, { value });

async function outcomeOf(response: Response) {
	const { error } = await response.json<{ error?: { code: string } }>();
	return [response.status, error?.code];
}

async function stored() {
	const read = async (query: string) => (await env.DB.prepare(query).all<Row>()).results;
	return {
		scores: await read('select * from scores order by assessment_id, section_id, student_id'),
		groupScores: await read('select * from group_scores order by assessment_id, group_id'),
		changes: await read('select * from score_changes order by rowid')
	};
}

async function history(): Promise<Row[]> {
	const { results } = await env.DB.prepare(
		'select student_id as student, cause, old_value as old, new_value as new from score_changes order by rowid'
	).all<Row>();
	return results;
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
	const componentId = await saveScheme(sectionId);
	await createAssessment(componentId, { id: PROJECT, name: 'Proyek' });
	await createAssessment(componentId, { id: QUIZ, name: 'Kuis' });
	for (const id of ['a', 'b', 'd', 'e']) await addStudent(id);
	await addStudent('gone', 'removed');
	await link(PROJECT, 'tugas');
	await addGroups('tugas', { [FIRST]: ['a', 'b', 'gone'], [SECOND]: ['d'] });
});

afterEach(() => vi.useRealTimers());

describe('a personal score', () => {
	it('is stored, replaced and cleared, with one change each time', async () => {
		const first = await type(8250, 'a', null, QUIZ);
		expect([first.status, await first.json()]).toEqual([
			200,
			{ score: { value: 8250, effective: 8250 } }
		]);
		await type(0, 'a', null, QUIZ);
		const cleared = await type(null, 'a', null, QUIZ);
		expect(await cleared.json()).toEqual({ score: { value: null, effective: null } });
		expect(await history()).toEqual([
			{ student: 'a', cause: 'typed', old: null, new: 8250 },
			{ student: 'a', cause: 'typed', old: 8250, new: 0 },
			{ student: 'a', cause: 'typed', old: 0, new: null }
		]);
		expect((await stored()).scores).toEqual([]);
	});

	it('takes both ends of the scale', async () => {
		for (const value of [0, 10_000]) expect((await type(value)).status).toBe(200);
	});

	it('sent again unchanged only moves its time', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		await type(8000, 'a', null, QUIZ);
		const before = await stored();
		vi.setSystemTime(Date.now() + 1000);
		await type(8000, 'a', null, QUIZ);
		const after = await stored();
		expect(after.scores).toEqual([{ ...before.scores[0], updated_at: Date.now() }]);
		expect(after.changes).toEqual(before.changes);
	});

	it('writes nothing when an empty one is cleared', async () => {
		await typeGroup(7000);
		const before = await stored();
		const response = await type(null);
		expect(await response.json()).toEqual({ score: { value: null, effective: 7000 } });
		expect(await stored()).toEqual(before);
	});

	it('belongs to one section only', async () => {
		const parallel = await createParallelSection(lecturer, sectionId);
		await enroll(parallel, 'a');
		await insertRow('scores', {
			assessment_id: QUIZ,
			section_id: parallel,
			student_id: 'a',
			value: 1000,
			updated_at: 0
		});
		await type(9000, 'a', null, QUIZ);
		await type(null, 'a', null, QUIZ);
		expect((await stored()).scores).toMatchObject([{ section_id: parallel, value: 1000 }]);
		expect(await history()).toMatchObject([{ old: null }, { old: 9000 }]);
	});
});

describe('an override', () => {
	it('departs from the group score, and its removal returns to it', async () => {
		await typeGroup(7000);
		const override = await type(9000);
		expect(await override.json()).toEqual({ score: { value: 9000, effective: 9000 } });
		await typeGroup(6000);
		const removed = await type(null);
		expect(await removed.json()).toEqual({ score: { value: null, effective: 6000 } });
		expect((await history()).filter(({ student }) => student === 'a')).toEqual([
			{ student: 'a', cause: 'group_score', old: null, new: 7000 },
			{ student: 'a', cause: 'typed', old: 7000, new: 9000 },
			{ student: 'a', cause: 'override_removed', old: 9000, new: 6000 }
		]);
	});

	it('equal to the group score is kept without a change', async () => {
		await typeGroup(7000);
		const { changes } = await stored();
		await type(7000);
		expect((await stored()).scores).toMatchObject([{ student_id: 'a', value: 7000 }]);
		expect((await stored()).changes).toEqual(changes);
		await typeGroup(5000);
		expect(await (await type(7000)).json()).toEqual({ score: { value: 7000, effective: 7000 } });
	});

	it('is empty again when the group has no score', async () => {
		await type(9000);
		await type(null);
		expect((await history()).at(-1)).toEqual({
			student: 'a',
			cause: 'override_removed',
			old: 9000,
			new: null
		});
	});
});

describe('a refused personal score', () => {
	it.each<[string, () => Promise<Response>, number, string]>([
		['an unknown assessment', () => type(1, 'a', null, 'lain'), 404, 'assessment_not_found'],
		['another scheme', () => type(1, 'a', null, 'asing'), 404, 'assessment_not_found'],
		['a student of a parallel section', () => type(1, 'p', null), 404, 'student_not_found'],
		['a removed student', () => type(1, 'gone'), 404, 'student_not_found'],
		['no group where there is one', () => type(1, 'a', null), 409, 'group_changed'],
		['another group', () => type(1, 'a', SECOND), 409, 'group_changed'],
		['a group where there is none', () => type(1, 'e'), 409, 'group_changed'],
		['a group for an assessment without one', () => type(1, 'a', FIRST, QUIZ), 409, 'group_changed']
	])('writes nothing for %s', async (_name, request, status, code) => {
		const elsewhere = await createSampleSection(lecturer);
		await enroll(elsewhere, 'a');
		await createAssessment(await saveScheme(elsewhere), { id: 'asing' });
		const parallel = await createParallelSection(lecturer, sectionId);
		await addStudent('p', 'active', parallel);
		await typeGroup(5000);
		await insertRow('scores', {
			assessment_id: PROJECT,
			section_id: sectionId,
			student_id: 'gone',
			value: 500,
			updated_at: 0
		});
		const before = await stored();
		expect(await outcomeOf(await request())).toEqual([status, code]);
		expect(await stored()).toEqual(before);
	});

	it.each([
		[{ value: -1, groupId: null }, 'value', 'out_of_range'],
		[{ value: 10_001, groupId: null }, 'value', 'out_of_range'],
		[{ value: 82.5, groupId: null }, 'value', 'invalid'],
		[{ value: '82', groupId: null }, 'value', 'invalid'],
		[{ value: true, groupId: null }, 'value', 'invalid'],
		[{ groupId: null }, 'value', 'required'],
		[{ value: 1 }, 'groupId', 'required'],
		[{ value: 1, groupId: '' }, 'groupId', 'invalid'],
		[{ value: 1, groupId: 5 }, 'groupId', 'invalid']
	])('answers 422 for %j', async (body, field, code) => {
		const response = await put(`${QUIZ}/scores/a`, body);
		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			error: { code: 'validation_failed', fields: [{ field, code }] }
		});
		expect(await stored()).toEqual({ scores: [], groupScores: [], changes: [] });
	});
});
