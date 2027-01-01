import { and, eq, exists, sql, type SQL } from 'drizzle-orm';
import { ApiError, HTTP_STATUS, validationFailed } from '#lib/server/api-error.ts';
import {
	activeEnrollmentsOf,
	assertGroupedAssignment,
	groupNotFound,
	isActivelyEnrolled,
	isGroupedAssignment,
	isGroupOf,
	type AssignmentTarget
} from '#lib/server/assignment-groups.ts';
import { assignmentGroupMembers, assignmentGroups } from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { assessmentLinks } from '#lib/server/db/grading-schema.ts';
import { recordChanges } from '#lib/server/score-changes.ts';
import { effectiveScoreOf, ownScoreOf, scoreOfGroup } from '#lib/server/section-scores.ts';

export type Membership = { studentId: string; groupId: string };

type Move = {
	target: AssignmentTarget;
	studentId: string;
	groupId: string | null;
	changedBy: string;
};

const GROUP_FIELD = 'groupId';

export function readMembershipGroup(body: unknown): string {
	const { groupId } = (body ?? {}) as Record<string, unknown>;
	if (typeof groupId === 'string' && groupId !== '') return groupId;
	throw validationFailed([{ field: GROUP_FIELD, code: 'required' }]);
}

async function assertPlaceable(target: AssignmentTarget, studentId: string): Promise<void> {
	await assertGroupedAssignment(target);
	const [enrollment] = await activeEnrollmentsOf(target.sectionId, studentId);
	if (enrollment) return;
	throw new ApiError({
		status: HTTP_STATUS.NOT_FOUND,
		code: 'student_not_found',
		message: 'This section has no such active student'
	});
}

function linkedAssessmentOf({ sectionId, assignmentId }: AssignmentTarget): SQL<string> {
	const isLink = and(
		eq(assessmentLinks.assignmentId, assignmentId),
		eq(assessmentLinks.sectionId, sectionId)
	);
	const link = getDb()
		.select({ assessmentId: assessmentLinks.assessmentId })
		.from(assessmentLinks)
		.where(isLink);
	return sql`${link}`;
}

function changeOfMove({ target, studentId, groupId, changedBy }: Move, condition: SQL | undefined) {
	const assessmentId = linkedAssessmentOf(target);
	const cell = { assessmentId, sectionId: target.sectionId, studentId };
	const inherited = groupId === null ? sql`null` : scoreOfGroup(assessmentId, groupId);
	return recordChanges(
		cell,
		{ cause: 'group_changed', changedBy, changedAt: Date.now() },
		sql`select ${studentId} as student_id, ${effectiveScoreOf(cell)} as old_value, coalesce(${ownScoreOf(cell)}, ${inherited}) as new_value where ${condition}`
	);
}

export async function placeStudent({
	target,
	studentId,
	groupId,
	changedBy
}: Move & { groupId: string }): Promise<Membership> {
	const db = getDb();
	const group = db
		.select({ found: sql`1` })
		.from(assignmentGroups)
		.where(isGroupOf(target, groupId));
	const condition = and(
		isActivelyEnrolled(target.sectionId, studentId),
		isGroupedAssignment(target),
		exists(group)
	);
	const [, placed] = await db.batch([
		changeOfMove({ target, studentId, groupId, changedBy }, condition),
		db
			.insert(assignmentGroupMembers)
			.select(sql`select ${target.assignmentId}, ${studentId}, ${groupId} where ${condition}`)
			.onConflictDoUpdate({
				target: [assignmentGroupMembers.assignmentId, assignmentGroupMembers.studentId],
				set: { groupId }
			})
			.returning({ studentId: assignmentGroupMembers.studentId })
	]);
	if (placed.length === 0) {
		await assertPlaceable(target, studentId);
		throw groupNotFound();
	}
	return { studentId, groupId };
}

export async function removeFromGroup(
	target: AssignmentTarget,
	studentId: string,
	changedBy: string
): Promise<void> {
	const db = getDb();
	const isAllowed = and(
		isActivelyEnrolled(target.sectionId, studentId),
		isGroupedAssignment(target)
	);
	const condition = and(
		eq(assignmentGroupMembers.assignmentId, target.assignmentId),
		eq(assignmentGroupMembers.studentId, studentId),
		isAllowed
	);
	const [, removed] = await db.batch([
		changeOfMove({ target, studentId, groupId: null, changedBy }, isAllowed),
		db
			.delete(assignmentGroupMembers)
			.where(condition)
			.returning({ studentId: assignmentGroupMembers.studentId })
	]);
	if (removed.length === 0) await assertPlaceable(target, studentId);
}
