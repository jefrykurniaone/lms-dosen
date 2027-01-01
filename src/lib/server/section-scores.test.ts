import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnrollmentStatus } from '#lib/server/db/schema.ts';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import type { SectionScores } from '#lib/server/section-scores.ts';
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

async function read(): Promise<SectionScores> {
	const path = `/api/sections/${sectionId}/scores`;
	return (await send('GET', path, undefined, { cookie: lecturer.cookie })).json();
}

const score = (assessment_id: string, student_id: string, value: number, section_id = sectionId) =>
	insertRow('scores', { assessment_id, section_id, student_id, value, updated_at: 0 });

async function fillClass(students: number, assessmentIds: string[]): Promise<void> {
	const ids = JSON.stringify(Array.from({ length: students }, (_, index) => `s${index}`));
	const run = (query: string, ...values: string[]) =>
		env.DB.prepare(query)
			.bind(...values)
			.run();
	await run(
		`insert into users (id, name, email, username, role, created_at, updated_at) select value, value, value, value, 'student', 0, 0 from json_each(?)`,
		ids
	);
	await run(
		`insert into enrollments (id, section_id, student_id, status, created_at, updated_at) select value, ?, value, 'active', 0, 0 from json_each(?)`,
		sectionId,
		ids
	);
	await run(
		`insert into scores select a.value, ?, s.value, 8250, 0 from json_each(?) as s, json_each(?) as a`,
		sectionId,
		ids,
		JSON.stringify(assessmentIds)
	);
}

async function countQueries(request: () => Promise<unknown>): Promise<number> {
	const statement = Object.getPrototypeOf(env.DB.prepare('select 1')) as D1PreparedStatement;
	const bind = vi.spyOn(statement, 'bind');
	await request();
	return bind.mock.calls.length;
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
});

afterEach(() => vi.restoreAllMocks());

describe('the scores of a section', () => {
	it('are empty before the scheme is saved', async () => {
		await addStudent('a');
		expect(await read()).toEqual({
			scheme: null,
			parallelSections: [{ id: sectionId, name: '1A' }],
			students: [{ id: 'a', studentNumber: 'a', name: 'Nama a', status: 'active' }],
			groups: [],
			scores: {},
			groupScores: {}
		});
	});

	it('hold the students, groups and scores of this section only', async () => {
		const componentId = await saveScheme(sectionId);
		for (const id of [PROJECT, QUIZ, 'solo']) await createAssessment(componentId, { id, name: id });
		for (const id of ['c', 'b', 'a']) await addStudent(id);
		await addStudent('gone', 'removed');
		await link(PROJECT, 'tugas');
		await addGroups('tugas', { 'Kelompok 10': [], [SECOND]: ['b'], [FIRST]: ['gone', 'a'] });
		await link('solo', 'tugas-solo', 'individual');
		await addGroups('tugas-solo', { lama: ['a'] });
		const parallel = await createParallelSection(lecturer, sectionId);
		await enroll(parallel, 'a');
		await score(QUIZ, 'a', 100, parallel);
		await score(QUIZ, 'a', 8250);
		await score(QUIZ, 'gone', 0);
		await score(PROJECT, 'b', 10_000);
		const group = { assessment_id: PROJECT, section_id: sectionId, updated_at: 0 };
		await insertRow('group_scores', { ...group, group_id: FIRST, value: 9000 });

		const { scheme, parallelSections, ...sheet } = await read();

		const schemePath = `/api/sections/${sectionId}/grading-scheme`;
		const view = await send('GET', schemePath, undefined, { cookie: lecturer.cookie });
		expect({ scheme, parallelSections }).toEqual(await view.json());
		const student = (id: string, status: EnrollmentStatus = 'active') => ({
			id,
			studentNumber: id,
			name: `Nama ${id}`,
			status
		});
		const assessmentId = PROJECT;
		expect(sheet).toEqual({
			students: [student('a'), student('b'), student('c'), student('gone', 'removed')],
			groups: [
				{ id: 'Kelompok 10', assessmentId, name: 'Kelompok 10', studentIds: [] },
				{ id: FIRST, assessmentId, name: FIRST, studentIds: ['a', 'gone'] },
				{ id: SECOND, assessmentId, name: SECOND, studentIds: ['b'] }
			],
			scores: { [QUIZ]: { a: 8250, gone: 0 }, [PROJECT]: { b: 10_000 } },
			groupScores: { [PROJECT]: { [FIRST]: 9000 } }
		});
	});

	it('take as many queries for 100 students and 12 assessments as for an empty section', async () => {
		const componentId = await saveScheme(sectionId);
		await read();
		const queries = await countQueries(read);
		vi.restoreAllMocks();
		const names = Array.from({ length: 12 }, (_, index) => `Kuis ${index}`);
		const ids: string[] = [];
		for (const name of names) ids.push(await createAssessment(componentId, { name }));
		await fillClass(100, ids);

		let sheet = await read();
		expect(await countQueries(async () => (sheet = await read()))).toBe(queries);

		expect(queries).toBeGreaterThan(1);
		expect(sheet.students).toHaveLength(100);
		expect(Object.keys(sheet.scores).toSorted()).toEqual(ids.toSorted());
		for (const values of Object.values(sheet.scores)) {
			expect(Object.values(values)).toEqual(Array(100).fill(8250));
		}
	});
});

describe('access', () => {
	const OPERATIONS: [string, string, object | undefined][] = [
		['GET', 'scores', undefined],
		['PUT', `assessments/${QUIZ}/scores/a`, { value: 1, groupId: null }],
		['PUT', `assessments/${PROJECT}/group-scores/${FIRST}`, { value: 1 }],
		['POST', `assessments/${QUIZ}/zero-fills`, {}],
		['GET', 'score-changes?studentId=a', undefined]
	];

	it.each(OPERATIONS)(
		'is for the lecturer of the section only: %s %s',
		async (method, path, body) => {
			const student = await createAccount('90000000001', 'student');
			const colleague = await createAccount('dosen.dua', 'lecturer');
			await enroll(sectionId, student.id);
			await addStudent('a');
			const componentId = await saveScheme(sectionId);
			for (const id of [PROJECT, QUIZ]) await createAssessment(componentId, { id, name: id });
			await link(PROJECT, 'tugas');
			await addGroups('tugas', { [FIRST]: ['a'] });
			const address = `/api/sections/${sectionId}/${path}`;
			const statusFor = async (headers: Record<string, string>) =>
				(await send(method, address, body, headers)).status;

			expect(await statusFor({ cookie: student.cookie })).toBe(403);
			expect(await statusFor({ cookie: colleague.cookie })).toBe(404);
			expect(await statusFor({})).toBe(401);
			const foreign = { cookie: lecturer.cookie, origin: 'https://lain.example' };
			if (body) expect(await statusFor(foreign)).toBe(403);
			const { results } = await env.DB.prepare(
				'select value from scores union all select value from group_scores'
			).all();
			expect(results).toEqual([]);
			expect(await statusFor({ cookie: lecturer.cookie })).toBe(200);
		}
	);
});
