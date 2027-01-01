import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupRoster } from '#lib/server/assignment-groups.ts';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import type { ScoreChangeView } from '#lib/server/score-changes.ts';
import type { SectionScores } from '#lib/server/section-scores.ts';
import {
	beforeNextBatch,
	count,
	createAccount,
	createAssessment,
	createRecord,
	createSampleSection,
	enroll,
	insertRow,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Changes = { changes: ScoreChangeView[] };

const DUE = '2090-01-05T23:59:59.999+07:00';
const ASSESSMENT = 'proyek';
const STUDENT = 'mahasiswa';
const MATE = 'teman';
const LOW = 8000;
const HIGH = 9000;
const OWN = 7500;

let lecturer: TestAccount;
let sectionId: string;
let assignmentId: string;
let first: string;
let second: string;

const call = (method: string, path: string, body?: unknown, account = lecturer) =>
	send(method, `/api/sections/${sectionId}/${path}`, body, { cookie: account.cookie });
const onAssignment = (method: string, path: string, body?: unknown, account = lecturer) =>
	call(method, `assignments/${assignmentId}/${path}`, body, account);

async function errorOf(response: Response) {
	const { error } = await response.json<{ error?: { code: string } }>();
	return [response.status, error?.code];
}

async function saveScheme(): Promise<void> {
	const body = {
		revision: null,
		components: [{ id: null, name: 'Tugas', weight: 10_000 }],
		rubricMinimums: [0, 2000, 4100, 6100, 8100],
		letterGrades: [{ name: 'E', minimum: 0 }]
	};
	const { scheme } = await (await call('PUT', 'grading-scheme', body)).json<SchemeView>();
	await createAssessment(scheme!.components[0]!.id, { id: ASSESSMENT });
}

async function addStudent(id: string): Promise<void> {
	const account = { id, name: `Nama ${id}`, email: `${id}@contoh.invalid`, username: id };
	await insertRow('users', { ...account, role: 'student', created_at: 0, updated_at: 0 });
	await enroll(sectionId, id);
}

async function addGroup(name: string): Promise<string> {
	const response = await onAssignment('POST', 'groups', { name });
	return (await response.json<{ group: { id: string } }>()).group.id;
}

const place = (groupId: string, studentId = STUDENT) =>
	onAssignment('PUT', `group-memberships/${studentId}`, { groupId });
const take = (studentId = STUDENT) => onAssignment('DELETE', `group-memberships/${studentId}`);
const deleteGroup = (groupId: string) => onAssignment('DELETE', `groups/${groupId}`);
const scoreGroup = (groupId: string, value: number | null) =>
	call('PUT', `assessments/${ASSESSMENT}/group-scores/${groupId}`, { value });
const scoreStudent = (value: number | null, groupId: string | null, studentId = STUDENT) =>
	call('PUT', `assessments/${ASSESSMENT}/scores/${studentId}`, { value, groupId });
const link = () => call('PUT', `assessment-links/${assignmentId}`, { assessmentId: ASSESSMENT });

async function historyOf(studentId = STUDENT) {
	const response = await call('GET', `score-changes?studentId=${studentId}`);
	const { changes } = await response.json<Changes>();
	return changes.map(({ cause, oldValue, newValue }) => [cause, oldValue, newValue]);
}

async function movesOf(studentId = STUDENT) {
	return (await historyOf(studentId)).filter(([cause]) => cause === 'group_changed');
}

async function expectLastChangeToMatch(studentId = STUDENT): Promise<void> {
	const sheet = await (await call('GET', 'scores')).json<SectionScores>();
	const group = sheet.groups.find(({ studentIds }) => studentIds.includes(studentId));
	const inherited = sheet.groupScores[ASSESSMENT]?.[group?.id ?? ''] ?? null;
	const effective = sheet.scores[ASSESSMENT]?.[studentId] ?? inherited;
	const [last] = await historyOf(studentId);
	expect(last?.[2] ?? null).toBe(effective);
}

const roster = async (): Promise<GroupRoster> => (await onAssignment('GET', 'groups')).json();

async function memberships(studentId = STUDENT): Promise<unknown[]> {
	const statement = env.DB.prepare(
		'select group_id from assignment_group_members where student_id = ?'
	);
	const { results } = await statement.bind(studentId).all();
	return results.map(({ group_id }) => group_id);
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
	await saveScheme();
	await addStudent(STUDENT);
	await addStudent(MATE);
	const sample = { title: 'Tugas', instructions: '', kind: 'group', dueAt: DUE };
	const body = { ...sample, attachmentFileIds: [] };
	assignmentId = await createRecord(`sections/${sectionId}/assignments`, body, lecturer);
	first = await addGroup('Kelompok 1');
	second = await addGroup('Kelompok 2');
	await place(first, MATE);
});

afterEach(() => vi.restoreAllMocks());

describe('moving a student between graded groups', () => {
	beforeEach(async () => {
		await link();
		await place(first);
		await scoreGroup(first, LOW);
		await scoreGroup(second, HIGH);
	});

	it('writes one change for every move, with the score of the new group', async () => {
		const answer = await place(second);
		expect(await answer.json()).toEqual({ membership: { studentId: STUDENT, groupId: second } });
		await expectLastChangeToMatch();
		await place(second);
		await take();
		await expectLastChangeToMatch();
		await take();
		await place(first);
		await expectLastChangeToMatch();

		expect(await movesOf()).toEqual([
			['group_changed', null, LOW],
			['group_changed', HIGH, null],
			['group_changed', LOW, HIGH]
		]);
		expect(await movesOf(MATE)).toEqual([]);
	});

	it('writes none when the score stays the same', async () => {
		await scoreGroup(second, LOW);
		const before = await historyOf();

		expect((await place(second)).status).toBe(200);
		expect(await historyOf()).toEqual(before);
		await expectLastChangeToMatch();
	});

	it('keeps an individual score and writes none', async () => {
		await scoreStudent(OWN, first);
		const before = await historyOf();

		await place(second);
		await take();
		await place(first);

		expect(await historyOf()).toEqual(before);
		await expectLastChangeToMatch();
	});

	it('empties the score in a group without one', async () => {
		await scoreGroup(second, null);
		await place(second);

		expect((await movesOf())[0]).toEqual(['group_changed', LOW, null]);
		await expectLastChangeToMatch();
	});

	it('names the lecturer as the one who changed it', async () => {
		await place(second);

		const response = await call('GET', `score-changes?studentId=${STUDENT}`);
		const [last] = (await response.json<Changes>()).changes;
		expect(last).toMatchObject({
			assessmentId: ASSESSMENT,
			changedBy: { name: 'Nama dosen.satu' }
		});
	});

	it('records the scores as they are when the move is written', async () => {
		beforeNextBatch(() => scoreGroup(second, OWN));
		await place(second);

		expect((await movesOf())[0]).toEqual(['group_changed', LOW, OWN]);
		await expectLastChangeToMatch();
	});
});

describe('a move that is refused just before the write', () => {
	beforeEach(async () => {
		await link();
		await place(first);
		await scoreGroup(first, LOW);
	});

	async function expectNoMove(attempt: () => Promise<Response>, refusal: unknown[]) {
		expect(await errorOf(await attempt())).toEqual(refusal);
		expect(await movesOf()).toEqual([]);
		expect(await memberships()).toEqual([first]);
	}

	it.each([
		['placement', () => place(second)],
		['removal', () => take()]
	])('writes no history for the %s of a removed student', async (_name, attempt) => {
		beforeNextBatch(() => env.DB.prepare("update enrollments set status = 'removed'").run());
		await expectNoMove(attempt, [404, 'student_not_found']);
	});

	it('writes no history when the new group is deleted', async () => {
		beforeNextBatch(() => deleteGroup(second));
		await expectNoMove(() => place(second), [404, 'group_not_found']);
	});

	it('writes no history when the assignment is no longer done in groups', async () => {
		await scoreGroup(second, HIGH);
		beforeNextBatch(() => env.DB.prepare("update assignments set kind = 'individual'").run());
		await expectNoMove(() => place(second), [409, 'assignment_not_grouped']);
	});
});

describe('an assignment without an assessment', () => {
	it('writes no history for a move', async () => {
		await place(first);
		await place(second);
		await take();

		expect(await count('score_changes')).toBe(0);
	});
});

describe('the group list with scores', () => {
	beforeEach(async () => {
		await link();
		await place(first);
	});

	it('gives the score of each group and the individual scores of active students', async () => {
		await scoreGroup(first, LOW);
		await scoreStudent(OWN, first, MATE);

		const { groups, ownScores } = await roster();

		expect(groups.map(({ hasScore, score }) => [hasScore, score])).toEqual([
			[true, LOW],
			[false, null]
		]);
		expect(ownScores).toEqual({ [MATE]: OWN });
		await env.DB.prepare("update enrollments set status = 'removed' where student_id = ?")
			.bind(MATE)
			.run();
		expect((await roster()).ownScores).toEqual({});
	});

	it('gives an individual score of 0 and that of an ungrouped student', async () => {
		await take();
		await scoreStudent(0, null);

		expect((await roster()).ownScores).toEqual({ [STUDENT]: 0 });
	});

	it('is for the lecturer only', async () => {
		await scoreGroup(first, LOW);
		const student = await createAccount('90000000001', 'student');
		await enroll(sectionId, student.id);
		const visitor = { id: '', cookie: '' };

		expect((await onAssignment('GET', 'groups', undefined, student)).status).toBe(403);
		expect((await onAssignment('GET', 'groups', undefined, visitor)).status).toBe(401);
	});
});
