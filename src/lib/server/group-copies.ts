import { and, count, eq, not, notExists, sql } from 'drizzle-orm';
import { ApiError, HTTP_STATUS, validationFailed } from '#lib/server/api-error.ts';
import {
	assertGroupedAssignment,
	GROUP_KIND,
	isActivelyEnrolled,
	isGroupedAssignment,
	listGroups,
	type AssignmentTarget,
	type GroupView
} from '#lib/server/assignment-groups.ts';
import { assignmentScored, hasScores } from '#lib/server/assignments.ts';
import {
	assignmentGroupMembers,
	assignmentGroups,
	assignments
} from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { isAssignmentScored } from '#lib/server/score-conditions.ts';

export type GroupCopy = { groups: GroupView[]; skippedStudents: number };

type Plan = { target: AssignmentTarget; sourceId: string; copies: string };

const SOURCE_FIELD = 'sourceAssignmentId';

export function readCopySource(body: unknown): string {
	const { sourceAssignmentId } = (body ?? {}) as Record<string, unknown>;
	if (typeof sourceAssignmentId === 'string' && sourceAssignmentId !== '') {
		return sourceAssignmentId;
	}
	throw validationFailed([{ field: SOURCE_FIELD, code: 'required' }]);
}

function hasNoGroups({ assignmentId }: AssignmentTarget) {
	return notExists(
		getDb()
			.select({ found: sql`1` })
			.from(assignmentGroups)
			.where(eq(assignmentGroups.assignmentId, assignmentId))
	);
}

function insertGroups({ target, sourceId, copies }: Plan) {
	const now = Date.now();
	const condition = and(
		eq(assignmentGroups.assignmentId, sourceId),
		isGroupedAssignment(target),
		isGroupedAssignment({ sectionId: target.sectionId, assignmentId: sourceId }),
		hasNoGroups(target),
		not(isAssignmentScored(target))
	);
	return getDb()
		.insert(assignmentGroups)
		.select(
			sql`select "copy"."value", ${target.assignmentId}, ${assignmentGroups.name}, ${assignmentGroups.nameKey}, ${now}, ${now} from json_each(${copies}) as "copy" inner join ${assignmentGroups} on ${assignmentGroups.id} = "copy"."key" where ${condition}`
		)
		.returning({ id: assignmentGroups.id });
}

function insertMembers({ target, sourceId, copies }: Plan) {
	const isCopied = sql`exists (select 1 from ${assignmentGroups} where ${assignmentGroups.id} = "copy"."value")`;
	const condition = and(
		eq(assignmentGroupMembers.assignmentId, sourceId),
		isActivelyEnrolled(target.sectionId, assignmentGroupMembers.studentId),
		isCopied
	);
	return getDb()
		.insert(assignmentGroupMembers)
		.select(
			sql`select ${target.assignmentId}, ${assignmentGroupMembers.studentId}, "copy"."value" from json_each(${copies}) as "copy" inner join ${assignmentGroupMembers} on ${assignmentGroupMembers.groupId} = "copy"."key" where ${condition}`
		);
}

function countSkipped({ target, sourceId }: Plan) {
	const isSkipped = and(
		eq(assignmentGroupMembers.assignmentId, sourceId),
		not(isActivelyEnrolled(target.sectionId, assignmentGroupMembers.studentId))
	);
	return getDb().select({ total: count() }).from(assignmentGroupMembers).where(isSkipped);
}

async function isSource(target: AssignmentTarget, sourceId: string): Promise<boolean> {
	if (sourceId === target.assignmentId) return false;
	const [source] = await getDb()
		.select({ id: assignments.id })
		.from(assignments)
		.where(
			and(
				eq(assignments.id, sourceId),
				eq(assignments.sectionId, target.sectionId),
				eq(assignments.kind, GROUP_KIND)
			)
		);
	return source !== undefined;
}

async function assertCopyable(target: AssignmentTarget, sourceId: string): Promise<void> {
	await assertGroupedAssignment(target);
	if (!(await isSource(target, sourceId))) {
		throw validationFailed([{ field: SOURCE_FIELD, code: 'unavailable' }]);
	}
	const { groups } = await listGroups(target);
	if (groups.length > 0) {
		throw new ApiError({
			status: HTTP_STATUS.CONFLICT,
			code: 'groups_exist',
			message: 'The assignment already has groups'
		});
	}
	if (await hasScores(target)) throw assignmentScored();
}

export async function copyGroups(target: AssignmentTarget, sourceId: string): Promise<GroupCopy> {
	const db = getDb();
	const sources = await db
		.select({ id: assignmentGroups.id })
		.from(assignmentGroups)
		.where(eq(assignmentGroups.assignmentId, sourceId));
	const newIds = sources.map(({ id }) => [id, crypto.randomUUID()]);
	const plan = { target, sourceId, copies: JSON.stringify(Object.fromEntries(newIds)) };
	const [inserted, , [skipped]] = await db.batch([
		insertGroups(plan),
		insertMembers(plan),
		countSkipped(plan)
	]);
	if (inserted.length === 0) await assertCopyable(target, sourceId);
	const { groups } = await listGroups(target);
	return { groups, skippedStudents: skipped?.total ?? 0 };
}
