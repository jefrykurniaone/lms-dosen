import { and, eq, exists, sql } from 'drizzle-orm';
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

export type Membership = { studentId: string; groupId: string };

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

export async function placeStudent(
	target: AssignmentTarget,
	studentId: string,
	groupId: string
): Promise<Membership> {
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
	const [placed] = await db.batch([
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

export async function removeFromGroup(target: AssignmentTarget, studentId: string): Promise<void> {
	const db = getDb();
	const condition = and(
		eq(assignmentGroupMembers.assignmentId, target.assignmentId),
		eq(assignmentGroupMembers.studentId, studentId),
		isActivelyEnrolled(target.sectionId, studentId),
		isGroupedAssignment(target)
	);
	const [removed] = await db.batch([
		db
			.delete(assignmentGroupMembers)
			.where(condition)
			.returning({ studentId: assignmentGroupMembers.studentId })
	]);
	if (removed.length === 0) await assertPlaceable(target, studentId);
}
