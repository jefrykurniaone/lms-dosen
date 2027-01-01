import { sql, type SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '#lib/server/db/client.ts';
import { assignmentGroups } from '#lib/server/db/coursework-schema.ts';
import { assessmentLinks, assessments } from '#lib/server/db/grading-schema.ts';
import { isAssessmentOf, type SchemeView } from '#lib/server/grading-schemes.ts';
import {
	isAnswerGraded,
	isAssignmentScored,
	isScoredIn,
	type AnswerOwner
} from '#lib/server/score-conditions.ts';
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

type Kind = 'individual' | 'group';
type Work = { sectionId: string; assignmentId: string };

const TIMES = { created_at: 0, updated_at: 0 };

let lecturer: TestAccount;
let student: string;
let classmate: string;
let sectionA: string;
let sectionB: string;
let componentId: string;
let essay: string;
let project: string;
let essayInA: Work;
let essayInB: Work;
let projectInA: Work;
let projectInB: Work;
let groupInA: string;
let otherGroupInA: string;
let groupInB: string;

async function saveScheme(sectionId: string): Promise<string> {
	const body = {
		revision: null,
		components: [{ id: null, name: 'Tugas', weight: 10_000 }],
		rubricMinimums: [0, 2000, 4100, 6100, 8100],
		letterGrades: [{ name: 'E', minimum: 0 }]
	};
	const path = `/api/sections/${sectionId}/grading-scheme`;
	const response = await send('PUT', path, body, { cookie: lecturer.cookie });
	return (await response.json<SchemeView>()).scheme!.components[0]!.id;
}

async function assignment(sectionId: string, kind: Kind, assessmentId?: string): Promise<Work> {
	const id = crypto.randomUUID();
	const row = { id, section_id: sectionId, title: 'Tugas', instructions: '', kind, due_at: 0 };
	await insertRow('assignments', { ...row, ...TIMES });
	if (assessmentId) {
		const link = { assessment_id: assessmentId, section_id: sectionId, assignment_id: id };
		await insertRow('assessment_links', link);
	}
	return { sectionId, assignmentId: id };
}

async function group({ assignmentId }: Work, name: string): Promise<string> {
	const id = crypto.randomUUID();
	const row = { id, assignment_id: assignmentId, name, name_key: name };
	await insertRow('assignment_groups', { ...row, ...TIMES });
	return id;
}

function score(assessment_id: string, section_id: string, student_id = student) {
	return insertRow('scores', { assessment_id, section_id, student_id, value: 0, updated_at: 0 });
}

function groupScore(assessment_id: string, section_id: string, group_id: string) {
	return insertRow('group_scores', {
		assessment_id,
		section_id,
		group_id,
		value: 0,
		updated_at: 0
	});
}

async function holds(condition: SQL): Promise<boolean> {
	const query = sql`select ${condition} as holds`;
	return (await getDb().get<{ holds: number }>(query)).holds === 1;
}

const isGraded = (work: Work, owner: AnswerOwner) => holds(isAnswerGraded(work, owner));

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = (await createAccount('90000000001', 'student')).id;
	classmate = (await createAccount('90000000002', 'student')).id;
	sectionA = await createSampleSection(lecturer, '1A');
	sectionB = await createParallelSection(lecturer, sectionA);
	for (const sectionId of [sectionA, sectionB]) {
		for (const id of [student, classmate]) await enroll(sectionId, id);
	}
	componentId = await saveScheme(sectionA);
	essay = await createAssessment(componentId, { name: 'Esai' });
	project = await createAssessment(componentId, { name: 'Proyek' });
	essayInA = await assignment(sectionA, 'individual', essay);
	essayInB = await assignment(sectionB, 'individual', essay);
	projectInA = await assignment(sectionA, 'group', project);
	projectInB = await assignment(sectionB, 'group', project);
	groupInA = await group(projectInA, 'Kelompok 1');
	otherGroupInA = await group(projectInA, 'Kelompok 2');
	groupInB = await group(projectInB, 'Kelompok 1');
});

describe('isScoredIn', () => {
	it('ignores the scores of a parallel section and of another assessment', async () => {
		await score(essay, sectionB);
		await groupScore(project, sectionB, groupInB);
		expect(await holds(isScoredIn(essay, sectionA))).toBe(false);
		expect(await holds(isScoredIn(project, sectionA))).toBe(false);
		expect(await holds(isScoredIn(essay, sectionB))).toBe(true);
		expect(await holds(isScoredIn(project, sectionB))).toBe(true);
	});

	it('holds with a score of one student only, and with a score of one group only', async () => {
		await score(project, sectionA);
		expect(await holds(isScoredIn(project, sectionA))).toBe(true);
		expect(await holds(isScoredIn(essay, sectionA))).toBe(false);
		await groupScore(essay, sectionA, groupInA);
		expect(await holds(isScoredIn(essay, sectionA))).toBe(true);
	});

	it('takes the columns of the statement around it', async () => {
		await score(essay, sectionB);
		const removed = await getDb()
			.delete(assessmentLinks)
			.where(isScoredIn(assessmentLinks.assessmentId, assessmentLinks.sectionId))
			.returning();
		expect(removed).toEqual([{ assessmentId: essay, ...essayInB }]);
	});
});

describe('isAssignmentScored', () => {
	it('ignores the scores of a parallel section and of another assessment', async () => {
		await score(essay, sectionB);
		await groupScore(project, sectionB, groupInB);
		expect(await holds(isAssignmentScored(essayInA))).toBe(false);
		expect(await holds(isAssignmentScored(projectInA))).toBe(false);
		expect(await holds(isAssignmentScored(essayInB))).toBe(true);
		expect(await holds(isAssignmentScored(projectInB))).toBe(true);
	});

	it('counts an individual score of a group assignment', async () => {
		await score(project, sectionA);
		expect(await holds(isAssignmentScored(projectInA))).toBe(true);
	});

	it('is false for an assignment without a link or asked in another section', async () => {
		await score(essay, sectionA);
		const unlinked = await assignment(sectionA, 'individual');
		expect(await holds(isAssignmentScored(unlinked))).toBe(false);
		expect(await holds(isAssignmentScored({ ...essayInA, sectionId: sectionB }))).toBe(false);
	});
});

describe('isAnswerGraded', () => {
	it('holds for the scored student only', async () => {
		await score(essay, sectionA);
		expect(await isGraded(essayInA, { studentId: student })).toBe(true);
		expect(await isGraded(essayInA, { studentId: classmate })).toBe(false);
	});

	it('holds for the scored group only', async () => {
		await groupScore(project, sectionA, groupInA);
		expect(await isGraded(projectInA, { groupId: groupInA })).toBe(true);
		expect(await isGraded(projectInA, { groupId: otherGroupInA })).toBe(false);
		expect(await isGraded(projectInA, { studentId: student })).toBe(false);
		const graded = await getDb()
			.select({ id: assignmentGroups.id })
			.from(assignmentGroups)
			.where(isAnswerGraded(projectInA, { groupId: assignmentGroups.id }));
		expect(graded).toEqual([{ id: groupInA }]);
	});

	it('ignores an override, which grades neither the group nor its member', async () => {
		await score(project, sectionA);
		expect(await isGraded(projectInA, { groupId: groupInA })).toBe(false);
		expect(await isGraded(projectInA, { studentId: student })).toBe(false);
	});

	it('ignores the same student in a parallel section, and an unlinked assignment', async () => {
		await score(essay, sectionB);
		expect(await isGraded(essayInA, { studentId: student })).toBe(false);
		expect(await isGraded(essayInB, { studentId: student })).toBe(true);
		const unlinked = await assignment(sectionB, 'individual');
		expect(await isGraded(unlinked, { studentId: student })).toBe(false);
	});
});

describe('isAssessmentOf', () => {
	it('holds in every parallel section and nowhere else', async () => {
		const elsewhere = await createSampleSection(lecturer);
		await saveScheme(elsewhere);
		expect(await holds(isAssessmentOf(essay, sectionA))).toBe(true);
		expect(await holds(isAssessmentOf(essay, sectionB))).toBe(true);
		expect(await holds(isAssessmentOf(essay, elsewhere))).toBe(false);
		expect(await holds(isAssessmentOf(componentId, sectionA))).toBe(false);
	});

	it('takes the column of the statement around it', async () => {
		const elsewhere = await createSampleSection(lecturer);
		await createAssessment(await saveScheme(elsewhere));
		const renamed = await getDb()
			.update(assessments)
			.set({ hasRubric: false })
			.where(isAssessmentOf(assessments.id, sectionB))
			.returning({ id: assessments.id });
		expect(renamed.map(({ id }) => id).toSorted()).toEqual([essay, project].toSorted());
	});
});
