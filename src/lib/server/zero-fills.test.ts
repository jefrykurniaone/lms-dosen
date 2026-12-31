import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EnrollmentStatus } from '#lib/server/db/schema.ts';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import {
	createAccount,
	createAssessment,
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

async function addStudent(id: string, status: EnrollmentStatus = 'active') {
	const account = { id, name: `Nama ${id}`, email: `${id}@lms.example`, username: id };
	await insertRow('users', { ...account, role: 'student', ...TIMES });
	await enroll(sectionId, id, status);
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

async function fill(assessmentId = PROJECT): Promise<Response> {
	const path = `/api/sections/${sectionId}/assessments/${assessmentId}/zero-fills`;
	return send('POST', path, {}, { cookie: lecturer.cookie });
}

async function valuesOf(table: 'scores' | 'group_scores', owner: string) {
	const { results } = await env.DB.prepare(
		`select ${owner} as owner, value from ${table} order by ${owner}`
	).all<{ owner: string; value: number }>();
	return Object.fromEntries(results.map(({ owner, value }) => [owner, value]));
}

const filled = async () =>
	(await history())
		.filter(({ cause }) => cause === 'zero_fill')
		.map((change) => `${change.student} ${change.old} ${change.new}`)
		.toSorted();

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

describe('filling with 0', () => {
	it('fills unscored groups and students without a group', async () => {
		const response = await fill();
		expect([response.status, await response.json()]).toEqual([200, { filledStudents: 4 }]);
		expect(await valuesOf('group_scores', 'group_id')).toEqual({ [FIRST]: 0, [SECOND]: 0 });
		expect(await valuesOf('scores', 'student_id')).toEqual({ e: 0 });
		expect(await filled()).toEqual(['a null 0', 'b null 0', 'd null 0', 'e null 0', 'gone null 0']);
	});

	it('never changes a score that exists', async () => {
		await typeGroup(8000);
		await type(9000, 'd', SECOND);
		await type(7000, 'e', null);
		expect(await (await fill()).json()).toEqual({ filledStudents: 0 });
		expect(await valuesOf('group_scores', 'group_id')).toEqual({ [FIRST]: 8000, [SECOND]: 0 });
		expect(await valuesOf('scores', 'student_id')).toEqual({ d: 9000, e: 7000 });
		expect(await filled()).toEqual([]);
	});

	it('counts and records only the members without an override', async () => {
		await type(9000);
		expect(await (await fill()).json()).toEqual({ filledStudents: 3 });
		expect(await filled()).toEqual(['b null 0', 'd null 0', 'e null 0', 'gone null 0']);
	});

	it('skips a group without an active student, and a removed student without a group', async () => {
		await addStudent('left', 'removed');
		await addStudent('alone', 'removed');
		await addGroups('tugas', { 'kelompok-3': ['left'], 'kelompok-4': [] });
		await fill();
		expect(await valuesOf('group_scores', 'group_id')).toEqual({ [FIRST]: 0, [SECOND]: 0 });
		expect(await filled()).toHaveLength(5);
		expect(await valuesOf('scores', 'student_id')).toEqual({ e: 0 });
	});

	it('fills every active student of an assessment without groups', async () => {
		await type(5000, 'a', null, QUIZ);
		expect(await (await fill(QUIZ)).json()).toEqual({ filledStudents: 3 });
		expect(await valuesOf('scores', 'student_id')).toEqual({ a: 5000, b: 0, d: 0, e: 0 });
		expect(await valuesOf('group_scores', 'group_id')).toEqual({});
	});

	it('changes nothing the second time', async () => {
		await fill();
		const before = await stored();
		expect(await (await fill()).json()).toEqual({ filledStudents: 0 });
		expect(await stored()).toEqual(before);
	});

	it('answers 404 for an assessment of another scheme', async () => {
		const elsewhere = await createSampleSection(lecturer);
		await createAssessment(await saveScheme(elsewhere), { id: 'asing' });
		await link('asing', 'tugas-asing');
		await addGroups('tugas-asing', { 'k-asing': ['a'] });
		expect(await outcomeOf(await fill('asing'))).toEqual([404, 'assessment_not_found']);
		expect(await stored()).toEqual({ scores: [], groupScores: [], changes: [] });
	});
});
