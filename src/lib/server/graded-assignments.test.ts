import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import type { StatusList } from '#lib/server/submission-status.ts';
import {
	beforeNextBatch,
	count,
	createAccount,
	createAssessment,
	createFileRow,
	createParallelSection,
	createRecord,
	createSampleSection,
	enroll,
	insertRow,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Kind = 'individual' | 'group';
type Work = { section: string; id: string; groupId: string | null; studentId: string };

const DUE = '2090-01-05T23:59:59.999+07:00';
const SCORE = 8000;
const ASSESSMENT = 'proyek';
const KINDS: Kind[] = ['individual', 'group'];
const SCORED = { status: 409, code: 'assignment_scored' };
const GROUP_SCORED = { status: 409, code: 'group_scored' };

let lecturer: TestAccount;
let sectionId: string;

const call = (method: string, section: string, path: string, body?: unknown) =>
	send(method, `/api/sections/${section}/${path}`, body, { cookie: lecturer.cookie });

async function errorOf(response: Response) {
	const { error } = await response.json<{ error?: { code: string } }>();
	return { status: response.status, code: error?.code };
}

async function saveScheme(): Promise<void> {
	const body = {
		revision: null,
		components: [{ id: null, name: 'Tugas', weight: 10_000 }],
		rubricMinimums: [0, 2000, 4100, 6100, 8100],
		letterGrades: [{ name: 'E', minimum: 0 }]
	};
	const response = await call('PUT', sectionId, 'grading-scheme', body);
	const { scheme } = await response.json<SchemeView>();
	await createAssessment(scheme!.components[0]!.id, { id: ASSESSMENT });
}

async function addStudent(section: string): Promise<string> {
	const id = crypto.randomUUID();
	const account = { id, name: 'Mahasiswa Contoh', email: `${id}@contoh.invalid`, username: id };
	await insertRow('users', { ...account, role: 'student', created_at: 0, updated_at: 0 });
	await enroll(section, id);
	return id;
}

async function assign(kind: Kind, section = sectionId): Promise<Work> {
	const sample = { title: 'Tugas', instructions: '', dueAt: DUE, attachmentFileIds: [] };
	const id = await createRecord(`sections/${section}/assignments`, { ...sample, kind }, lecturer);
	const studentId = await addStudent(section);
	const work: Work = { section, id, studentId, groupId: null };
	if (kind === 'individual') return work;
	const groups = `assignments/${id}/groups`;
	const made = await call('POST', section, groups, { name: 'Kelompok 1' });
	const groupId = (await made.json<{ group: { id: string } }>()).group.id;
	const membership = `assignments/${id}/group-memberships/${studentId}`;
	await call('PUT', section, membership, { groupId });
	return { ...work, groupId };
}

async function linked(kind: Kind, section = sectionId): Promise<Work> {
	const work = await assign(kind, section);
	await call('PUT', section, `assessment-links/${work.id}`, { assessmentId: ASSESSMENT });
	return work;
}

function score({ section, groupId, studentId }: Work, value: number | null = SCORE) {
	const base = `assessments/${ASSESSMENT}`;
	if (groupId) return call('PUT', section, `${base}/group-scores/${groupId}`, { value });
	return call('PUT', section, `${base}/scores/${studentId}`, { value, groupId: null });
}

function override({ section, groupId, studentId }: Work) {
	const path = `assessments/${ASSESSMENT}/scores/${studentId}`;
	return call('PUT', section, path, { value: SCORE, groupId });
}

async function handIn({ id, studentId, groupId }: Work, sender = studentId) {
	await insertRow('submissions', {
		id: crypto.randomUUID(),
		assignment_id: id,
		student_id: groupId ? null : sender,
		group_id: groupId,
		submitted_by: sender,
		submitted_at: 0,
		revision: 1
	});
}

const remove = ({ section, id }: Work, submissions = 0) =>
	call('DELETE', section, `assignments/${id}?submissionCount=${submissions}`);

const change = ({ section, id }: Work, body: unknown) =>
	call('PATCH', section, `assignments/${id}`, body);

const deleteGroup = ({ section, id, groupId }: Work) =>
	call('DELETE', section, `assignments/${id}/groups/${groupId}`);

const otherKind = ({ groupId }: Work): Kind => (groupId ? 'individual' : 'group');

async function statusOf({ section, id }: Work): Promise<StatusList> {
	return (await call('GET', section, `assignments/${id}/submissions`)).json();
}

async function snapshot() {
	const read = async (query: string) => (await env.DB.prepare(query).all()).results;
	return {
		assignments: await read('select id, title, kind, due_at from assignments order by id'),
		groups: await read('select * from assignment_groups order by id'),
		members: await read('select * from assignment_group_members order by student_id'),
		submissions: await read('select * from submissions order by id'),
		links: await read('select * from assessment_links order by assignment_id'),
		scores: await read('select * from scores order by student_id'),
		groupScores: await read('select * from group_scores order by group_id'),
		changes: await read('select * from score_changes order by rowid')
	};
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
	await saveScheme();
});

afterEach(() => vi.restoreAllMocks());

describe.each(KINDS)('a %s assignment with a score', (kind) => {
	it('can be neither deleted nor changed in kind', async () => {
		const work = await linked(kind);
		await handIn(work);
		await score(work);
		const before = await snapshot();
		const fileId = await createFileRow(lecturer);

		expect(await errorOf(await remove(work, 1))).toEqual(SCORED);
		expect(await errorOf(await remove(work, 0))).toEqual(SCORED);
		expect(await errorOf(await change(work, { kind: otherKind(work) }))).toEqual(SCORED);
		const withFile = { kind: otherKind(work), attachmentFileIds: [fileId] };
		expect(await errorOf(await change(work, withFile))).toEqual(SCORED);
		expect(await snapshot()).toEqual(before);
	});

	it('still takes another title, also together with its own kind', async () => {
		const work = await linked(kind);
		await score(work);

		expect((await change(work, { title: 'Esai', kind })).status).toBe(200);
		expect((await snapshot()).assignments).toMatchObject([{ title: 'Esai', kind }]);
	});

	it('is not deleted when the score arrives just before the write', async () => {
		const work = await linked(kind);
		beforeNextBatch(() => score(work));

		expect(await errorOf(await remove(work))).toEqual(SCORED);
		expect(await count('assignments')).toBe(1);
		expect(await count('assessment_links')).toBe(1);
		expect(await count('assignment_groups')).toBe(work.groupId ? 1 : 0);
	});

	it('keeps its kind when the score arrives just before the write', async () => {
		const work = await linked(kind);
		beforeNextBatch(() => score(work));

		expect(await errorOf(await change(work, { kind: otherKind(work) }))).toEqual(SCORED);
		expect((await snapshot()).assignments).toMatchObject([{ kind }]);
	});

	it('is free again once the score is empty, and its history stays', async () => {
		const work = await linked(kind);
		await score(work);
		await score(work, null);
		const changes = await count('score_changes');

		expect((await change(work, { kind: otherKind(work) })).status).toBe(200);
		expect((await remove(work)).status).toBe(204);
		expect(await count('assignments')).toBe(0);
		expect(await count('assessment_links')).toBe(0);
		expect(await count('assessments')).toBe(1);
		expect(changes).toBe(2);
		expect(await count('score_changes')).toBe(changes);
	});

	it('is not held by the scores of a parallel Kelas', async () => {
		const parallel = await createParallelSection(lecturer, sectionId);
		await score(await linked(kind, parallel));
		const changed = await linked(kind);
		const deleted = await assign(kind);

		expect((await change(changed, { kind: otherKind(changed) })).status).toBe(200);
		expect((await remove(changed)).status).toBe(204);
		expect((await remove(deleted)).status).toBe(204);
		expect(await count('assignments')).toBe(1);
	});
});

describe('a group assignment with nothing but an individual score', () => {
	it('can be neither deleted nor changed in kind', async () => {
		const work = await linked('group');
		await override(work);
		const before = await snapshot();

		expect(before.scores).toHaveLength(1);
		expect(await errorOf(await remove(work))).toEqual(SCORED);
		expect(await errorOf(await change(work, { kind: 'individual' }))).toEqual(SCORED);
		expect(await snapshot()).toEqual(before);
	});
});

describe('a group with a score', () => {
	it('is not deleted, also with a submission', async () => {
		const work = await linked('group');
		await score(work);
		const before = await snapshot();

		expect(await errorOf(await deleteGroup(work))).toEqual(GROUP_SCORED);
		expect(await snapshot()).toEqual(before);
		await handIn(work);
		expect(await errorOf(await deleteGroup(work))).toEqual(GROUP_SCORED);
		expect(await count('assignment_group_members')).toBe(1);
	});

	it('is not deleted when the score arrives just before the write', async () => {
		const work = await linked('group');
		beforeNextBatch(() => score(work));

		expect(await errorOf(await deleteGroup(work))).toEqual(GROUP_SCORED);
		expect(await count('assignment_group_members')).toBe(1);
	});

	it('is deleted once empty, and leaves the individual score of a member', async () => {
		const work = await linked('group');
		await override(work);
		await score(work);
		await score(work, null);

		expect((await deleteGroup(work)).status).toBe(204);
		expect(await count('assignment_groups')).toBe(0);
		expect((await snapshot()).scores).toMatchObject([{ value: SCORE }]);
	});
});

describe('what the delete dialog is told', () => {
	it('counts the answers of removed students apart, and deletes with the whole count', async () => {
		const work = await assign('individual');
		const gone = await addStudent(sectionId);
		await handIn(work);
		await handIn(work, gone);
		await env.DB.prepare("update enrollments set status = 'removed' where student_id = ?")
			.bind(gone)
			.run();

		const listed = await statusOf(work);

		expect(listed).toMatchObject({
			submissionCount: 2,
			removedSubmissionCount: 1,
			isScored: false
		});
		expect((await remove(work, listed.submissionCount)).status).toBe(204);
	});

	it('counts no group answer as one of a removed student', async () => {
		const work = await assign('group');
		await handIn(work);
		await env.DB.prepare("update enrollments set status = 'removed'").run();

		expect(await statusOf(work)).toMatchObject({
			submissionCount: 1,
			removedSubmissionCount: 0
		});
	});

	it.each(KINDS)('says whether a %s assignment has a score', async (kind) => {
		const work = await linked(kind);
		expect(await statusOf(work)).toMatchObject({ isScored: false });
		await score(work);
		expect(await statusOf(work)).toMatchObject({ isScored: true });
	});
});
