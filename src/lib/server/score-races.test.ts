import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnrollmentStatus } from '#lib/server/db/schema.ts';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import type { ScoreChangeView } from '#lib/server/score-changes.ts';
import type { ScoredGroup, SectionScores } from '#lib/server/section-scores.ts';
import {
	beforeNextBatch,
	createAccount,
	createAssessment,
	createSampleSection,
	enroll,
	holdBatches,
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

type Step = () => Promise<unknown>;

const fill = () =>
	send(
		'POST',
		`/api/sections/${sectionId}/assessments/${PROJECT}/zero-fills`,
		{},
		{ cookie: lecturer.cookie }
	);
const run = (query: string, ...values: string[]) =>
	env.DB.prepare(query)
		.bind(...values)
		.run();
const members = (method: string, id: string, body?: object) =>
	send(method, `/api/sections/${sectionId}/assignments/tugas/group-memberships/${id}`, body, {
		cookie: lecturer.cookie
	});
const place = (id: string, groupId: string) => members('PUT', id, { groupId });
const unplace = (id: string) => members('DELETE', id);
const expel = (id: string) =>
	run(`update enrollments set status = 'removed' where student_id = ?`, id);

async function effectiveOf(id: string) {
	const { changes } = await read<Changes>(`score-changes?studentId=${id}`);
	return changes[0]?.newValue ?? null;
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

afterEach(() => vi.restoreAllMocks());

describe('a personal score whose student changes between the read and the write', () => {
	it.each<[string, Step, () => Promise<Response>, number, string]>([
		['moves to another group', () => place('a', SECOND), () => type(9000), 409, 'group_changed'],
		['leaves the group', () => unplace('a'), () => type(9000), 409, 'group_changed'],
		['joins a group', () => place('e', FIRST), () => type(9000, 'e', null), 409, 'group_changed'],
		[
			'gets a group through a new link',
			async () => {
				await link(QUIZ, 'tugas-kuis');
				await addGroups('tugas-kuis', { 'kelompok-kuis': ['a'] });
			},
			() => type(9000, 'a', null, QUIZ),
			409,
			'group_changed'
		],
		['is removed', () => expel('a'), () => type(9000), 404, 'student_not_found'],
		[
			'works alone after all',
			() => run(`update assignments set kind = 'individual'`),
			() => type(9000),
			409,
			'group_changed'
		]
	])('is refused when the student %s', async (_name, step, request, status, code) => {
		const before = await stored();
		beforeNextBatch(step);
		expect(await outcomeOf(await request())).toEqual([status, code]);
		expect(await stored()).toEqual(before);
	});

	it.each<[string, Step]>([
		['moves', () => place('a', SECOND)],
		['is removed', () => expel('a')]
	])('keeps its override when the student %s before it is cleared', async (_name, step) => {
		await type(9000);
		const before = await stored();
		beforeNextBatch(step);
		expect((await type(null)).ok).toBe(false);
		expect(await stored()).toEqual(before);
	});
});

describe('two writes at the same moment', () => {
	const PAIRS: [string, () => Promise<Response>, () => Promise<Response>][] = [
		['two scores of one student', () => type(7000), () => type(8000)],
		['a score and its clearing', () => type(7000), () => type(null)],
		['two group scores', () => typeGroup(7000), () => typeGroup(8000)],
		['a group score and an override', () => typeGroup(7000), () => type(8000)],
		['a group score and a removed override', () => typeGroup(7000), () => type(null)],
		['a fill and a score', fill, () => type(8000, 'e', null)],
		['a fill and a group score', fill, () => typeGroup(8000)],
		['two fills', fill, fill]
	];

	it.each(PAIRS)('keep one chain: %s', async (_name, first, second) => {
		await type(5000);
		holdBatches(2);
		const responses = await Promise.all([first(), second()]);
		expect(responses.map(({ status }) => status)).toEqual([200, 200]);
		await expectWholeHistory();
	});

	it('leave the last of two scores standing, with both in the history', async () => {
		holdBatches(2);
		await Promise.all([type(7000), type(8000)]);
		const { changes } = await read<Changes>('score-changes?studentId=a');
		expect(changes.map(({ newValue }) => newValue).toSorted()).toEqual([7000, 8000]);
		expect(changes[0]!.oldValue).toBe(changes[1]!.newValue);
		const sheet = await read<SectionScores>('scores');
		expect(sheet.scores).toEqual({ [PROJECT]: { a: changes[0]!.newValue } });
	});
});

describe('a group score beside a change of its members', () => {
	it('leaves an override that has just been typed', async () => {
		beforeNextBatch(() => type(9000));
		await typeGroup(7000);
		expect([await effectiveOf('a'), await effectiveOf('b')]).toEqual([9000, 7000]);
		await expectWholeHistory();
	});

	it('skips a member who has just left, and reaches one who has just joined', async () => {
		beforeNextBatch(async () => {
			await place('a', SECOND);
			await place('e', FIRST);
		});
		await typeGroup(7000);
		expect([await effectiveOf('a'), await effectiveOf('e')]).toEqual([null, 7000]);
		await expectWholeHistory();
	});

	it('is refused when the group is deleted meanwhile', async () => {
		beforeNextBatch(() => run('delete from assignment_groups where id = ?', FIRST));
		expect(await outcomeOf(await typeGroup(7000))).toEqual([404, 'group_not_found']);
		expect(await stored()).toEqual({ scores: [], groupScores: [], changes: [] });
	});
});

describe('a fill beside another change', () => {
	it('never changes a score that has just been typed', async () => {
		beforeNextBatch(async () => {
			await typeGroup(8000);
			await type(7000, 'e', null);
		});
		expect(await (await fill()).json()).toEqual({ filledStudents: 1 });
		const values = [await effectiveOf('a'), await effectiveOf('e'), await effectiveOf('d')];
		expect(values).toEqual([8000, 7000, 0]);
		await expectWholeHistory();
	});

	it('gives nothing to a student who has just been removed or joined a scored group', async () => {
		await typeGroup(8000);
		beforeNextBatch(async () => {
			await expel('d');
			await place('e', FIRST);
		});
		expect(await (await fill()).json()).toEqual({ filledStudents: 0 });
		const { scores, groupScores } = await stored();
		expect([scores, groupScores.length]).toEqual([[], 1]);
	});
});
