import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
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

describe('a group score', () => {
	it('reaches every member, the removed one included, and nobody else', async () => {
		const response = await typeGroup(8000);
		expect([response.status, await response.json()]).toEqual([
			200,
			{ groupScore: { value: 8000 } }
		]);
		const change = { cause: 'group_score', old: null, new: 8000 };
		expect(
			(await history()).toSorted((one, other) => (one.student! < other.student! ? -1 : 1))
		).toEqual([
			{ student: 'a', ...change },
			{ student: 'b', ...change },
			{ student: 'gone', ...change }
		]);
		expect((await stored()).scores).toEqual([]);
	});

	it('leaves an override alone, and writes no change for it', async () => {
		await type(9000);
		const { scores } = await stored();
		await typeGroup(8000);
		await typeGroup(7000);
		await typeGroup(null);
		expect((await stored()).scores).toEqual(scores);
		expect((await history()).filter(({ student }) => student === 'a')).toHaveLength(1);
		expect((await history()).filter(({ student }) => student === 'b')).toEqual([
			{ student: 'b', cause: 'group_score', old: null, new: 8000 },
			{ student: 'b', cause: 'group_score', old: 8000, new: 7000 },
			{ student: 'b', cause: 'group_score', old: 7000, new: null }
		]);
	});

	it('sent again unchanged only moves its time', async () => {
		await typeGroup(8000);
		await env.DB.prepare('update group_scores set updated_at = 5').run();
		const { changes } = await stored();
		await typeGroup(8000);
		const after = await stored();
		expect(after.changes).toEqual(changes);
		expect(after.groupScores[0]!.updated_at).toBeGreaterThan(5);
	});

	it('writes nothing when an empty one is cleared', async () => {
		await typeGroup(8000, SECOND);
		const before = await stored();
		const response = await typeGroup(null);
		expect(await response.json()).toEqual({ groupScore: { value: null } });
		expect(await stored()).toEqual(before);
	});

	it.each<[string, () => Promise<Response>, string]>([
		['an unknown assessment', () => typeGroup(1, FIRST, 'lain'), 'assessment_not_found'],
		['another scheme', () => typeGroup(1, 'k-asing', 'asing'), 'assessment_not_found'],
		['an unknown group', () => typeGroup(1, 'k-lain'), 'group_not_found'],
		['the group of another assignment', () => typeGroup(1, 'k-esai'), 'group_not_found'],
		['an assessment without an assignment', () => typeGroup(1, FIRST, QUIZ), 'group_not_found'],
		['the group of a parallel section', () => typeGroup(1, 'k-paralel'), 'group_not_found'],
		[
			'an old group of an individual assignment',
			() => typeGroup(1, 'k-lama', 'solo'),
			'group_not_found'
		]
	])('writes nothing for %s', async (_name, request, code) => {
		const elsewhere = await createSampleSection(lecturer);
		const parallel = await createParallelSection(lecturer, sectionId);
		const { component_id } = (await env.DB.prepare(
			'select component_id from assessments'
		).first<Row>())!;
		await createAssessment(String(component_id), { id: 'esai', name: 'Esai' });
		await createAssessment(String(component_id), { id: 'solo', name: 'Solo' });
		await createAssessment(await saveScheme(elsewhere), { id: 'asing' });
		await link('esai', 'tugas-esai');
		await link('solo', 'tugas-solo', 'individual');
		await link('asing', 'tugas-asing', 'group');
		await link(PROJECT, 'tugas-paralel', 'group', parallel);
		await addGroups('tugas-esai', { 'k-esai': ['a'] });
		await addGroups('tugas-solo', { 'k-lama': ['a'] });
		await addGroups('tugas-asing', { 'k-asing': ['a'] });
		await addGroups('tugas-paralel', { 'k-paralel': [] });
		const before = await stored();
		expect(await outcomeOf(await request())).toEqual([404, code]);
		expect(await stored()).toEqual(before);
	});

	it.each([-1, 10_001, 82.5, '82', undefined])('answers 422 for %j', async (value) => {
		expect(await outcomeOf(await typeGroup(value))).toEqual([422, 'validation_failed']);
		expect((await stored()).groupScores).toEqual([]);
	});
});
