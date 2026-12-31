import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnrollmentStatus } from '#lib/server/db/schema.ts';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import type { ScoreChangeView } from '#lib/server/score-changes.ts';
import type { ScoredGroup, SectionScores } from '#lib/server/section-scores.ts';
import {
	createAccount,
	createAssessment,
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

type Changes = { changes: ScoreChangeView[] };

async function read<Answer>(path: string): Promise<Answer> {
	const address = `/api/sections/${sectionId}/${path}`;
	return (await send('GET', address, undefined, { cookie: lecturer.cookie })).json();
}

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

async function expectWholeHistory(): Promise<void> {
	const sheet = await read<SectionScores>('scores');
	for (const { id } of sheet.students) {
		const { changes } = await read<Changes>(`score-changes?studentId=${id}`);
		for (const assessmentId of [PROJECT, QUIZ]) {
			const isOwnGroup = (group: ScoredGroup) =>
				group.assessmentId === assessmentId && group.studentIds.includes(id);
			const groupId = sheet.groups.find(isOwnGroup)?.id ?? '';
			const inherited = sheet.groupScores[assessmentId]?.[groupId] ?? null;
			const effective = sheet.scores[assessmentId]?.[id] ?? inherited;
			const chain = changes.filter((change) => change.assessmentId === assessmentId).toReversed();
			const cell = `${assessmentId} ${id}`;
			expect([cell, chain.at(-1)?.newValue ?? null]).toEqual([cell, effective]);
			expect(chain.map(({ oldValue }) => oldValue)).toEqual(
				[null, ...chain.map(({ newValue }) => newValue)].slice(0, chain.length)
			);
			expect(chain.every(({ oldValue, newValue }) => oldValue !== newValue)).toBe(true);
		}
	}
}

const fill = (assessmentId = PROJECT) =>
	send(
		'POST',
		`/api/sections/${sectionId}/assessments/${assessmentId}/zero-fills`,
		{},
		{ cookie: lecturer.cookie }
	);

const changesOf = async (id: string) =>
	(await read<Changes>(`score-changes?studentId=${id}`)).changes;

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

describe('the history of a whole section', () => {
	it('ends at the effective score of every student after every kind of write', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const steps: [string, () => Promise<Response>][] = [
			['a group score', () => typeGroup(8000)],
			['an override', () => type(9000)],
			['an override equal to the group score', () => type(8000, 'b')],
			['another group score', () => typeGroup(7000)],
			['the same group score', () => typeGroup(7000)],
			['an override removed', () => type(null)],
			['a score without a group', () => type(5000, 'e', null)],
			['a score without an assignment', () => type(4000, 'a', null, QUIZ)],
			['a fill of groups', () => fill()],
			['a fill of students', () => fill(QUIZ)],
			['a group score over a fill', () => typeGroup(6000, SECOND)],
			['a score cleared', () => type(null, 'e', null)],
			['a group score cleared', () => typeGroup(null)],
			['an override removed without a group score', () => type(null, 'b')],
			['a fill after clearing', () => fill()]
		];
		for (const [name, step] of steps) {
			expect([name, (await step()).status]).toEqual([name, 200]);
			await expectWholeHistory();
		}
	});

	it('ends at the last score when the clock of a later write is behind', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const now = Date.now();
		await type(8000);
		vi.setSystemTime(now - 5000);
		await type(7000);
		vi.setSystemTime(now - 2000);
		await type(6000);
		expect((await changesOf('a')).map(({ newValue }) => newValue)).toEqual([6000, 7000, 8000]);
		await expectWholeHistory();
	});
});

describe('reading the history', () => {
	it('lists the changes of one student, newest first', async () => {
		await env.DB.prepare(`update users set title_prefix = 'Dr.' where id = ?`)
			.bind(lecturer.id)
			.run();
		await typeGroup(8000);
		await type(9000);
		const changedBy = { name: 'Dr. Nama dosen.satu' };
		const changedAt = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) as string;
		const change = { assessmentId: PROJECT, changedAt, changedBy };
		expect(await changesOf('a')).toEqual([
			{ ...change, cause: 'typed', oldValue: 8000, newValue: 9000 },
			{ ...change, cause: 'group_score', oldValue: null, newValue: 8000 }
		]);
		expect(await changesOf('gone')).toHaveLength(1);
		expect(await changesOf('e')).toEqual([]);
	});

	it('shows nothing of another section', async () => {
		await type(9000);
		const elsewhere = await createSampleSection(lecturer);
		await enroll(elsewhere, 'a');
		sectionId = elsewhere;
		expect(await changesOf('a')).toEqual([]);
		expect(await read('score-changes?studentId=b')).toMatchObject({
			error: { status: 404, code: 'student_not_found' }
		});
	});

	it('needs a student', async () => {
		expect(await read('score-changes')).toMatchObject({
			error: { status: 422, fields: [{ field: 'studentId', code: 'required' }] }
		});
	});

	it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('cannot be changed with %s', async (method) => {
		await type(9000);
		const before = await changesOf('a');
		const path = `/api/sections/${sectionId}/score-changes?studentId=a`;
		const response = await send(method, path, {}, { cookie: lecturer.cookie });
		expect(response.status).toBe(405);
		expect(await changesOf('a')).toEqual(before);
	});
});
