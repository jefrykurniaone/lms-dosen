import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import type { OwnScores } from '#lib/server/own-scores.ts';
import {
	createAccount,
	createAssessment,
	createParallelSection,
	createSampleSection,
	enroll,
	insertRow,
	send,
	type TestAccount
} from '../../../test/setup.ts';

const TIMES = { created_at: 0, updated_at: 0 };
const ESSAY = 'id-esai';
const PROJECT = 'id-proyek';
const FINAL_EXAM = 'id-uas';
const MINE = 'id-kelompok-saya';
const OTHERS = 'id-kelompok-lain';
const PARALLEL = 'id-kelompok-paralel';
const MATE = 'id-teman';
const STRANGER = 'id-lain';
const REMOVED = 'id-keluar';
const SCHEME = {
	revision: null,
	components: [
		{ id: null, name: 'Tugas', weight: 2500 },
		{ id: null, name: 'Kuis', weight: 1500 },
		{ id: null, name: 'Keaktifan', weight: 1000 },
		{ id: null, name: 'UTS', weight: 2000 },
		{ id: null, name: 'UAS', weight: 3000 }
	],
	rubricMinimums: [0, 2000, 4100, 6100, 8100],
	letterGrades: [
		{ name: 'A', minimum: 8000 },
		{ name: 'B', minimum: 7000 },
		{ name: 'E', minimum: 0 }
	]
};
const ASSESSMENTS = [
	{ id: ESSAY, name: 'Esai', component: 0, value: 8200, has_rubric: 1 },
	{ id: PROJECT, name: 'Proyek', component: 0, value: 8500, has_rubric: 1 },
	{ id: 'id-kuis-1', name: 'Kuis 1', component: 1, value: 7800, has_rubric: 0 },
	{ id: 'id-kuis-2', name: 'Kuis 2', component: 1, value: 9000, has_rubric: 0 },
	{ id: 'id-aktif', name: 'Diskusi', component: 2, value: 8800, has_rubric: 0 },
	{ id: 'id-uts', name: 'Ujian tengah', component: 3, value: 7400, has_rubric: 0 },
	{ id: FINAL_EXAM, name: 'Ujian akhir', component: 4, value: 7900, has_rubric: 0 }
];

let lecturer: TestAccount;
let student: TestAccount;
let sectionId: string;

const pathOf = (id: string) => `/api/sections/${id}/scores/mine`;
const ask = ({ cookie }: TestAccount, path = pathOf(sectionId)) =>
	send('GET', path, undefined, { cookie });
const readText = async (path?: string) => (await ask(student, path)).text();
const read = async () => (await (await ask(student)).json<{ scores: OwnScores }>()).scores;

async function outcomeOf(response: Response) {
	const { error } = await response.json<{ error: { code: string } }>();
	return [response.status, error.code];
}

async function saveScheme(id: string): Promise<string[]> {
	const path = `/api/sections/${id}/grading-scheme`;
	const response = await send('PUT', path, SCHEME, { cookie: lecturer.cookie });
	return (await response.json<SchemeView>()).scheme!.components.map((component) => component.id);
}

async function publish(assessmentId: string, isPublished = true) {
	const path = `/api/sections/${sectionId}/assessments/${assessmentId}`;
	const response = await send('PATCH', path, { isPublished }, { cookie: lecturer.cookie });
	expect(response.status).toBe(200);
}

const score = (assessment_id: string, value: number, student_id = student.id, id = sectionId) =>
	insertRow('scores', { assessment_id, section_id: id, student_id, value, updated_at: 0 });

function groupScore(group_id: string, value: number, section_id = sectionId) {
	const row = { assessment_id: PROJECT, section_id, group_id, value, updated_at: 0 };
	return insertRow('group_scores', row);
}

async function scoreAll(except: string[] = []) {
	for (const { id, value } of ASSESSMENTS) if (!except.includes(id)) await score(id, value);
}

async function addStudent(id: string, status?: 'removed') {
	const account = { id, name: `Nama ${id}`, email: `${id}@lms.example`, username: id };
	await insertRow('users', { ...account, role: 'student', ...TIMES });
	await enroll(sectionId, id, status);
}

async function addGroups(
	assignment_id: string,
	groups: Record<string, string[]>,
	section_id = sectionId
) {
	const task = { section_id, title: 'Proyek', instructions: '', due_at: 0, ...TIMES };
	await insertRow('assignments', { ...task, id: assignment_id, kind: 'group' });
	await insertRow('assessment_links', { assessment_id: PROJECT, section_id, assignment_id });
	for (const [id, members] of Object.entries(groups)) {
		await insertRow('assignment_groups', { id, assignment_id, name: id, name_key: id, ...TIMES });
		for (const student_id of members) {
			await insertRow('assignment_group_members', { assignment_id, student_id, group_id: id });
		}
	}
}

async function prepareScheme() {
	const componentIds = await saveScheme(sectionId);
	for (const [position, { id, name, component, has_rubric }] of [
		...ASSESSMENTS.entries()
	].toReversed()) {
		const row = { id, name, has_rubric, position, published_at: 1 };
		await createAssessment(componentIds[component]!, row);
	}
	for (const id of [MATE, STRANGER]) await addStudent(id);
	await addStudent(REMOVED, 'removed');
	await addGroups('id-tugas', { [MINE]: [student.id, MATE, REMOVED], [OTHERS]: [STRANGER] });
}

function entry(name: string, value: number | null, rubricIndex: number | null = null) {
	return { name, isPublished: true, value, rubricIndex };
}

const COMPONENTS = [
	{
		name: 'Tugas',
		weight: 2500,
		score: 8350,
		assessments: [entry('Esai', 8200, 4), entry('Proyek', 8500, 4)]
	},
	{
		name: 'Kuis',
		weight: 1500,
		score: 8400,
		assessments: [entry('Kuis 1', 7800), entry('Kuis 2', 9000)]
	},
	{ name: 'Keaktifan', weight: 1000, score: 8800, assessments: [entry('Diskusi', 8800)] },
	{ name: 'UTS', weight: 2000, score: 7400, assessments: [entry('Ujian tengah', 7400)] },
	{ name: 'UAS', weight: 3000, score: 7900, assessments: [entry('Ujian akhir', 7900)] }
];
const COMPLETE = {
	components: COMPONENTS,
	finalScore: 8078,
	letterGrade: 'A',
	collected: { points: 8078, weight: 10_000 }
};

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount('90000000001', 'student');
	sectionId = await createSampleSection(lecturer);
	await enroll(sectionId, student.id);
});

describe('the scores of a student', () => {
	it('are null before the scheme is saved', async () => {
		const response = await ask(student);
		expect(response.headers.get('cache-control')).toBe('private, no-store');
		expect([response.status, await response.text()]).toEqual([200, '{"scores":null}']);
	});

	it('hold exactly the published scores, and what follows from them', async () => {
		await prepareScheme();
		await scoreAll([PROJECT]);
		await groupScore(MINE, 8500);
		expect(JSON.parse(await readText())).toEqual({ scores: COMPLETE });

		await publish(FINAL_EXAM, false);
		const draft = { name: 'Ujian akhir', isPublished: false, value: null, rubricIndex: null };
		const finalExam = { name: 'UAS', weight: 3000, score: null, assessments: [draft] };
		expect(await read()).toEqual({
			components: [...COMPONENTS.slice(0, 4), finalExam],
			finalScore: null,
			letterGrade: null,
			collected: { points: 5708, weight: 7000 }
		});
		await publish(FINAL_EXAM);
		expect(await read()).toEqual(COMPLETE);
	});

	it('tell an empty published score from 0, and grade only the 0', async () => {
		await prepareScheme();
		await score(ESSAY, 0);
		const { components, collected } = await read();
		const assessments = [entry('Esai', 0, 0), entry('Proyek', null)];
		expect(components[0]).toEqual({ name: 'Tugas', weight: 2500, score: null, assessments });
		expect(collected).toEqual({ points: 0, weight: 0 });
	});
});

describe('an unpublished assessment', () => {
	it.each<[string, string, () => Promise<unknown>]>([
		['a personal score', ESSAY, () => score(ESSAY, 8200)],
		['a group score', PROJECT, () => groupScore(MINE, 8500)],
		['an override', PROJECT, () => score(PROJECT, 8500)],
		[
			'an override of a group score',
			PROJECT,
			async () => [await groupScore(MINE, 100), await score(PROJECT, 8500)]
		]
	])('answers the same text with and without %s', async (_name, assessmentId, fill) => {
		await prepareScheme();
		await scoreAll([assessmentId]);
		await publish(assessmentId, false);
		const empty = await readText();
		await fill();
		expect(await readText()).toBe(empty);
		await publish(assessmentId);
		expect(await read()).toEqual(COMPLETE);
		await publish(assessmentId, false);
		expect(await readText()).toBe(empty);
	});
});

describe('the scores of others', () => {
	it('never appear, whatever the student has', async () => {
		await prepareScheme();
		const parallel = await createParallelSection(lecturer, sectionId);
		await enroll(parallel, student.id);
		await addGroups('id-tugas-paralel', { [PARALLEL]: [student.id] }, parallel);
		await env.DB.prepare(
			'delete from assignment_group_members where group_id = ? and student_id = ?'
		)
			.bind(MINE, student.id)
			.run();
		const foreign: number[] = [];
		const next = () => foreign[foreign.push(1101 + foreign.length * 7) - 1]!;
		for (const { id } of ASSESSMENTS) {
			for (const other of [MATE, STRANGER, REMOVED]) await score(id, next(), other);
			await score(id, next(), student.id, parallel);
		}
		for (const id of [MINE, OTHERS]) await groupScore(id, next());
		await groupScore(PARALLEL, next(), parallel);
		const nothing = await read();
		const values = nothing.components.flatMap(({ assessments }) =>
			assessments.map(({ value }) => value)
		);
		expect(values).toEqual(ASSESSMENTS.map(() => null));

		await scoreAll();
		const text = await readText();
		expect(JSON.parse(text)).toEqual({ scores: COMPLETE });
		const numbers = (text.match(/\d+/g) ?? []).map(Number);
		expect(numbers.filter((number) => foreign.includes(number))).toEqual([]);
		expect(await readText(`${pathOf(sectionId)}?studentId=${MATE}`)).toBe(text);
	});

	it('leave no trace of an override or a group', async () => {
		await prepareScheme();
		await scoreAll([PROJECT]);
		await groupScore(MINE, 8500);
		const asMember = await readText();
		await score(PROJECT, 6100);
		const withOverride = await read();
		expect(withOverride.components[0]!.assessments[1]).toEqual(entry('Proyek', 6100, 3));
		await env.DB.prepare('update scores set value = 8500 where assessment_id = ?')
			.bind(PROJECT)
			.run();
		expect(await readText()).toBe(asMember);
	});
});

describe('access', () => {
	it('is for an active student of the section only', async () => {
		await prepareScheme();
		await scoreAll();
		const colleague = await createAccount('dosen.dua', 'lecturer');
		const outsider = await createAccount('90000000002', 'student');
		await enroll(await createParallelSection(lecturer, sectionId), outsider.id);
		const refused = [404, 'section_not_found'];
		expect(await outcomeOf(await ask(lecturer))).toEqual([403, 'forbidden']);
		expect(await outcomeOf(await ask(colleague))).toEqual(refused);
		expect(await outcomeOf(await ask(outsider))).toEqual(refused);
		expect(await outcomeOf(await send('GET', pathOf(sectionId)))).toEqual([401, 'unauthenticated']);

		await env.DB.prepare(`update enrollments set status = 'removed' where student_id = ?`)
			.bind(student.id)
			.run();
		expect(await outcomeOf(await ask(student))).toEqual(refused);
	});

	it('waits for the initial password to be changed', async () => {
		await prepareScheme();
		await scoreAll();
		await env.DB.prepare('update users set must_change_password = 1').run();
		expect(await outcomeOf(await ask(student))).toEqual([403, 'password_change_required']);
	});
});
