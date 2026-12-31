import { and, eq, exists, notExists, or, sql, type SQL } from 'drizzle-orm';
import { assignmentGroupMembers, assignmentGroups } from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { groupScores, scores } from '#lib/server/db/grading-schema.ts';
import { enrollments, sections } from '#lib/server/db/schema.ts';
import { isAssessmentOf } from '#lib/server/grading-schemes.ts';
import { recordChanges } from '#lib/server/score-changes.ts';
import {
	assessmentNotFound,
	effectiveScoreOf,
	groupIdOf,
	groupsOf
} from '#lib/server/section-scores.ts';

export type FilledAssessment = { sectionId: string; assessmentId: string };

const ZERO = 0;
const IS_ACTIVE = eq(enrollments.status, 'active');

function hasActiveMember({ sectionId }: FilledAssessment): SQL {
	const isMemberEnrollment = and(
		eq(enrollments.studentId, assignmentGroupMembers.studentId),
		eq(enrollments.sectionId, sectionId),
		IS_ACTIVE
	);
	return exists(
		getDb()
			.select({ groupId: assignmentGroupMembers.groupId })
			.from(assignmentGroupMembers)
			.innerJoin(enrollments, isMemberEnrollment)
			.where(eq(assignmentGroupMembers.groupId, assignmentGroups.id))
	);
}

function isUnscored(target: FilledAssessment): SQL {
	const isOfGroup = and(
		eq(groupScores.assessmentId, target.assessmentId),
		eq(groupScores.groupId, assignmentGroups.id)
	);
	return notExists(
		getDb().select({ groupId: groupScores.groupId }).from(groupScores).where(isOfGroup)
	);
}

function isEmptyIn(target: FilledAssessment): SQL | undefined {
	return and(
		eq(enrollments.sectionId, target.sectionId),
		isAssessmentOf(target.assessmentId, target.sectionId),
		sql`${effectiveScoreOf({ ...target, studentId: enrollments.studentId })} is null`
	);
}

function countFilled(target: FilledAssessment) {
	const filled = sql`(select count(*) from ${enrollments} where ${and(isEmptyIn(target), IS_ACTIVE)})`;
	return getDb()
		.select({
			isAssessment: isAssessmentOf(target.assessmentId, target.sectionId)
				.mapWith(Boolean)
				.as('is_assessment'),
			filledStudents: filled.mapWith(Number).as('filled_students')
		})
		.from(sections)
		.where(eq(sections.id, target.sectionId));
}

function changesOfFilled(target: FilledAssessment, changedBy: string, changedAt: number) {
	const groupId = groupIdOf({ ...target, studentId: enrollments.studentId });
	const isInFilledGroup = sql`${groupId} in ${groupsOf(target, hasActiveMember(target))}`;
	const condition = and(isEmptyIn(target), or(IS_ACTIVE, isInFilledGroup));
	return recordChanges(
		target,
		{ cause: 'zero_fill', changedBy, changedAt },
		sql`select ${enrollments.studentId} as student_id, null as old_value, ${ZERO} as new_value from ${enrollments} where ${condition}`
	);
}

function fillGroups(target: FilledAssessment, now: number) {
	const { assessmentId, sectionId } = target;
	const fillable = groupsOf(target, and(isUnscored(target), hasActiveMember(target)));
	return getDb()
		.insert(groupScores)
		.select(
			sql`select ${assessmentId}, ${sectionId}, fillable.id, ${ZERO}, ${now} from ${fillable} as fillable where ${isAssessmentOf(assessmentId, sectionId)}`
		);
}

function fillUngrouped(target: FilledAssessment, now: number) {
	const { assessmentId, sectionId } = target;
	const { studentId } = enrollments;
	const isUngrouped = sql`${groupIdOf({ ...target, studentId })} is null`;
	return getDb()
		.insert(scores)
		.select(
			sql`select ${assessmentId}, ${sectionId}, ${studentId}, ${ZERO}, ${now} from ${enrollments} where ${and(isEmptyIn(target), IS_ACTIVE, isUngrouped)}`
		);
}

export async function fillWithZero(target: FilledAssessment, changedBy: string): Promise<number> {
	const now = Date.now();
	const [[state]] = await getDb().batch([
		countFilled(target),
		changesOfFilled(target, changedBy, now),
		fillGroups(target, now),
		fillUngrouped(target, now)
	]);
	if (!state?.isAssessment) throw assessmentNotFound();
	return state.filledStudents;
}
