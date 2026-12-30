import { and, asc, eq, exists, notExists, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { ApiError, HTTP_STATUS } from '#lib/server/api-error.ts';
import { namingOf, refuseDuplicate, type NameInput } from '#lib/server/catalog.ts';
import {
	assignmentGroupMembers,
	assignmentGroups,
	assignments,
	submissions
} from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { enrollments, users } from '#lib/server/db/schema.ts';

export type AssignmentTarget = { sectionId: string; assignmentId: string };

export type GroupMember = { id: string; studentNumber: string; name: string };

export type GroupView = {
	id: string;
	name: string;
	hasSubmission: boolean;
	members: GroupMember[];
};

export type GroupRoster = { groups: GroupView[]; ungroupedStudents: GroupMember[] };

export const GROUP_KIND = 'group';
const NAME_FIELD = 'name';
const FOUND = { found: sql`1` };
const GROUP_ORDER = new Intl.Collator('id', { numeric: true });

function conflict(code: string, message: string): ApiError {
	return new ApiError({ status: HTTP_STATUS.CONFLICT, code, message });
}

export function groupNotFound(): ApiError {
	return new ApiError({
		status: HTTP_STATUS.NOT_FOUND,
		code: 'group_not_found',
		message: 'This assignment has no such group'
	});
}

function isAssignmentOf({ sectionId, assignmentId }: AssignmentTarget): SQL | undefined {
	return and(eq(assignments.id, assignmentId), eq(assignments.sectionId, sectionId));
}

export function isGroupedAssignment(target: AssignmentTarget): SQL {
	return exists(
		getDb()
			.select(FOUND)
			.from(assignments)
			.where(and(isAssignmentOf(target), eq(assignments.kind, GROUP_KIND)))
	);
}

export function isGroupOf({ assignmentId }: AssignmentTarget, groupId: string): SQL | undefined {
	return and(eq(assignmentGroups.id, groupId), eq(assignmentGroups.assignmentId, assignmentId));
}

export function activeEnrollmentsOf(sectionId: string, studentId: string | SQLWrapper) {
	const condition = and(
		eq(enrollments.sectionId, sectionId),
		eq(enrollments.studentId, studentId),
		eq(enrollments.status, 'active')
	);
	return getDb().select(FOUND).from(enrollments).where(condition);
}

export function isActivelyEnrolled(sectionId: string, studentId: string | SQLWrapper): SQL {
	return exists(activeEnrollmentsOf(sectionId, studentId));
}

async function kindOf(target: AssignmentTarget): Promise<string> {
	const [assignment] = await getDb()
		.select({ kind: assignments.kind })
		.from(assignments)
		.where(isAssignmentOf(target));
	if (assignment) return assignment.kind;
	throw new ApiError({
		status: HTTP_STATUS.NOT_FOUND,
		code: 'assignment_not_found',
		message: 'This section has no such assignment'
	});
}

export async function assertGroupedAssignment(target: AssignmentTarget): Promise<void> {
	if ((await kindOf(target)) === GROUP_KIND) return;
	throw conflict('assignment_not_grouped', 'The assignment is not done in groups');
}

function activeStudentsOf({ sectionId, assignmentId }: AssignmentTarget) {
	const isMembership = and(
		eq(assignmentGroupMembers.assignmentId, assignmentId),
		eq(assignmentGroupMembers.studentId, users.id)
	);
	return getDb()
		.select({
			id: users.id,
			studentNumber: users.username,
			name: users.name,
			groupId: assignmentGroupMembers.groupId
		})
		.from(enrollments)
		.innerJoin(users, eq(users.id, enrollments.studentId))
		.leftJoin(assignmentGroupMembers, isMembership)
		.where(and(eq(enrollments.sectionId, sectionId), eq(enrollments.status, 'active')))
		.orderBy(asc(users.username));
}

export async function listGroups(target: AssignmentTarget): Promise<GroupRoster> {
	await kindOf(target);
	const db = getDb();
	const named = await db
		.select({ id: assignmentGroups.id, name: assignmentGroups.name })
		.from(assignmentGroups)
		.where(eq(assignmentGroups.assignmentId, target.assignmentId));
	const answered = await db
		.select({ groupId: submissions.groupId })
		.from(submissions)
		.where(eq(submissions.assignmentId, target.assignmentId));
	const students = await activeStudentsOf(target);
	const membersOf = (wanted: string | null): GroupMember[] =>
		students
			.filter(({ groupId }) => groupId === wanted)
			.map(({ id, studentNumber, name }) => ({ id, studentNumber, name }));
	const groups = named
		.sort((one, other) => GROUP_ORDER.compare(one.name, other.name))
		.map(({ id, name }) => ({
			id,
			name,
			hasSubmission: answered.some(({ groupId }) => groupId === id),
			members: membersOf(id)
		}));
	return { groups, ungroupedStudents: membersOf(null) };
}

export async function createGroup(
	target: AssignmentTarget,
	{ name }: NameInput
): Promise<GroupView> {
	const id = crypto.randomUUID();
	const now = Date.now();
	const { nameKey } = namingOf(name);
	const inserted = await refuseDuplicate(NAME_FIELD, () =>
		getDb()
			.insert(assignmentGroups)
			.select(
				sql`select ${id}, ${target.assignmentId}, ${name}, ${nameKey}, ${now}, ${now} where ${isGroupedAssignment(target)}`
			)
			.returning({ id: assignmentGroups.id })
	);
	if (inserted.length === 0) {
		await assertGroupedAssignment(target);
		throw groupNotFound();
	}
	return { id, name, hasSubmission: false, members: [] };
}

export async function renameGroup(
	target: AssignmentTarget,
	groupId: string,
	{ name }: NameInput
): Promise<GroupView> {
	const change = { ...namingOf(name), updatedAt: new Date() };
	await refuseDuplicate(NAME_FIELD, () =>
		getDb()
			.update(assignmentGroups)
			.set(change)
			.where(and(isGroupOf(target, groupId), isGroupedAssignment(target)))
	);
	await assertGroupedAssignment(target);
	const { groups } = await listGroups(target);
	const renamed = groups.find(({ id }) => id === groupId);
	if (!renamed) throw groupNotFound();
	return renamed;
}

async function deletionRefusal(target: AssignmentTarget, groupId: string): Promise<ApiError> {
	await assertGroupedAssignment(target);
	const [group] = await getDb()
		.select({ id: assignmentGroups.id })
		.from(assignmentGroups)
		.where(isGroupOf(target, groupId));
	if (!group) return groupNotFound();
	return conflict('in_use', 'The group already has a submission');
}

export async function deleteGroup(target: AssignmentTarget, groupId: string): Promise<void> {
	const db = getDb();
	const submitted = db.select(FOUND).from(submissions).where(eq(submissions.groupId, groupId));
	const condition = and(
		isGroupOf(target, groupId),
		isGroupedAssignment(target),
		notExists(submitted)
	);
	const [deleted] = await db.batch([
		db.delete(assignmentGroups).where(condition).returning({ id: assignmentGroups.id })
	]);
	if (deleted.length === 0) throw await deletionRefusal(target, groupId);
}
