import { and, asc, desc, eq, exists, inArray, sql, type SQL } from 'drizzle-orm';
import { ApiError, HTTP_STATUS, validationFailed } from '#lib/server/api-error.ts';
import type { AssignmentChange, AssignmentInput } from '#lib/server/assignment-input.ts';
import {
	assignmentAttachments,
	assignments,
	files,
	submissions,
	type AssignmentKind
} from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import {
	areAllAttachable,
	attachFiles,
	FILE_VIEW,
	purgeFiles,
	releaseFiles,
	type FileView
} from '#lib/server/file-store.ts';
import { isAssignmentScored } from '#lib/server/score-conditions.ts';

export type AssignmentSummary = {
	id: string;
	title: string;
	kind: AssignmentKind;
	dueAt: string;
	closedAt: string | null;
};

export type AssignmentView = AssignmentSummary & { instructions: string; attachments: FileView[] };

type Target = { sectionId: string; assignmentId: string };

const SUMMARY_ROW = {
	id: assignments.id,
	title: assignments.title,
	kind: assignments.kind,
	dueAt: assignments.dueAt,
	closedAt: assignments.closedAt
};

function assignmentNotFound(): ApiError {
	return new ApiError({
		status: HTTP_STATUS.NOT_FOUND,
		code: 'assignment_not_found',
		message: 'This section has no such assignment'
	});
}

export function assignmentScored(): ApiError {
	return new ApiError({
		status: HTTP_STATUS.CONFLICT,
		code: 'assignment_scored',
		message: 'The assignment already has a score in this section'
	});
}

function attachmentUnavailable(): ApiError {
	return validationFailed([{ field: 'attachmentFileIds', code: 'unavailable' }]);
}

function isTarget({ sectionId, assignmentId }: Target): SQL | undefined {
	return and(eq(assignments.id, assignmentId), eq(assignments.sectionId, sectionId));
}

export async function hasScores(target: Target): Promise<boolean> {
	const [row] = await getDb()
		.select({ isScored: isAssignmentScored(target).mapWith(Boolean) })
		.from(assignments)
		.where(isTarget(target));
	return row?.isScored === true;
}

function summaryOf<Row extends { dueAt: Date; closedAt: Date | null }>(row: Row) {
	return {
		...row,
		dueAt: row.dueAt.toISOString(),
		closedAt: row.closedAt?.toISOString() ?? null
	};
}

export async function listAssignments(sectionId: string): Promise<AssignmentSummary[]> {
	const rows = await getDb()
		.select(SUMMARY_ROW)
		.from(assignments)
		.where(eq(assignments.sectionId, sectionId))
		.orderBy(
			sql`${assignments.closedAt} is not null`,
			desc(assignments.closedAt),
			asc(assignments.dueAt)
		);
	return rows.map(summaryOf);
}

export async function findAssignment(
	sectionId: string,
	assignmentId: string
): Promise<AssignmentView> {
	const db = getDb();
	const [row] = await db
		.select({ ...SUMMARY_ROW, instructions: assignments.instructions })
		.from(assignments)
		.where(isTarget({ sectionId, assignmentId }));
	if (!row) throw assignmentNotFound();
	const attachments = await db
		.select(FILE_VIEW)
		.from(assignmentAttachments)
		.innerJoin(files, eq(files.id, assignmentAttachments.fileId))
		.where(eq(assignmentAttachments.assignmentId, assignmentId))
		.orderBy(asc(assignmentAttachments.position));
	return { ...summaryOf(row), attachments };
}

function isListed(fileIds: readonly string[]): SQL {
	return sql`(select value from json_each(${JSON.stringify(fileIds)}))`;
}

function insertAttachments(assignmentId: string, fileIds: readonly string[], condition: SQL) {
	return getDb()
		.insert(assignmentAttachments)
		.select(
			sql`select ${assignmentId}, "key", "value" from json_each(${JSON.stringify(fileIds)}) where ${condition}`
		);
}

function attachAssigned(assignmentId: string, fileIds: readonly string[], uploaderId: string) {
	const assigned = getDb()
		.select({ fileId: assignmentAttachments.fileId })
		.from(assignmentAttachments)
		.where(eq(assignmentAttachments.assignmentId, assignmentId));
	return attachFiles(fileIds, uploaderId, inArray(files.id, assigned));
}

function hasAssignment(condition: SQL | undefined): SQL {
	return exists(
		getDb()
			.select({ found: sql`1` })
			.from(assignments)
			.where(condition)
	);
}

export async function createAssignment(
	uploaderId: string,
	sectionId: string,
	{ title, instructions, kind, dueAt, attachmentFileIds }: AssignmentInput
): Promise<AssignmentView> {
	const db = getDb();
	const id = crypto.randomUUID();
	const now = Date.now();
	const isCreated = hasAssignment(eq(assignments.id, id));
	const [inserted] = await db.batch([
		db
			.insert(assignments)
			.select(
				sql`select ${id}, ${sectionId}, ${title}, ${instructions}, ${kind}, ${dueAt.getTime()}, null, ${now}, ${now} where ${areAllAttachable(attachmentFileIds, uploaderId)}`
			)
			.returning({ id: assignments.id }),
		insertAttachments(id, attachmentFileIds, isCreated),
		attachAssigned(id, attachmentFileIds, uploaderId)
	]);
	if (inserted.length === 0) throw attachmentUnavailable();
	return findAssignment(sectionId, id);
}

function keepsAnswersValid(target: Target, kind: AssignmentKind | undefined): SQL | undefined {
	if (!kind) return undefined;
	const answered = getDb()
		.select({ found: sql`1` })
		.from(submissions)
		.where(eq(submissions.assignmentId, assignments.id));
	return sql`(${assignments.kind} = ${kind} or (not exists ${answered} and not ${isAssignmentScored(target)}))`;
}

function areAllUsable(
	fileIds: readonly string[],
	current: readonly FileView[],
	uploaderId: string
): SQL | undefined {
	const isKept = (fileId: string) => current.some(({ id }) => id === fileId);
	const kept = fileIds.filter(isKept);
	const added = fileIds.filter((fileId) => !isKept(fileId));
	const areStillAttached = sql`(select count(*) from ${files} where ${files.state} = 'attached' and ${files.id} in ${isListed(kept)}) = ${kept.length}`;
	return and(areAllAttachable(added, uploaderId), areStillAttached);
}

function updateWhere(change: AssignmentChange, condition: SQL | undefined) {
	const { title, instructions, kind, dueAt, isClosed } = change;
	const now = new Date();
	const closing = sql`coalesce(${assignments.closedAt}, ${now.getTime()})`;
	const closedAt = isClosed ? closing : null;
	return getDb()
		.update(assignments)
		.set({
			title,
			instructions,
			kind,
			dueAt,
			closedAt: isClosed === undefined ? undefined : closedAt,
			updatedAt: now
		})
		.where(condition)
		.returning({ id: assignments.id });
}

async function writeWithAttachments(
	uploaderId: string,
	target: Target,
	change: AssignmentChange,
	fileIds: readonly string[]
): Promise<boolean> {
	const db = getDb();
	const { assignmentId, sectionId } = target;
	const { attachments } = await findAssignment(sectionId, assignmentId);
	const condition = and(
		isTarget(target),
		keepsAnswersValid(target, change.kind),
		areAllUsable(fileIds, attachments, uploaderId)
	);
	const isWritten = hasAssignment(condition);
	const isOfAssignment = eq(assignmentAttachments.assignmentId, assignmentId);
	const dropped = db
		.select({ fileId: assignmentAttachments.fileId })
		.from(assignmentAttachments)
		.where(and(isOfAssignment, sql`${assignmentAttachments.fileId} not in ${isListed(fileIds)}`));
	const [updated, released] = await db.batch([
		updateWhere(change, condition),
		releaseFiles(dropped, isWritten),
		db.delete(assignmentAttachments).where(and(isOfAssignment, isWritten)),
		insertAttachments(assignmentId, fileIds, isWritten),
		attachAssigned(assignmentId, fileIds, uploaderId)
	]);
	await purgeFiles(released.map(({ id }) => id));
	return updated.length > 0;
}

async function writeFields(target: Target, change: AssignmentChange): Promise<boolean> {
	const condition = and(isTarget(target), keepsAnswersValid(target, change.kind));
	const [updated] = await getDb().batch([updateWhere(change, condition)]);
	return updated.length > 0;
}

async function refusalOf(target: Target, { kind }: AssignmentChange): Promise<ApiError> {
	const current = await findAssignment(target.sectionId, target.assignmentId);
	if (kind === undefined || kind === current.kind) return attachmentUnavailable();
	if (await hasScores(target)) return assignmentScored();
	const answered = await getDb()
		.select({ id: submissions.id })
		.from(submissions)
		.where(eq(submissions.assignmentId, target.assignmentId))
		.limit(1);
	if (answered.length === 0) return attachmentUnavailable();
	return new ApiError({
		status: HTTP_STATUS.CONFLICT,
		code: 'assignment_has_submissions',
		message: 'The kind cannot change once the assignment has a submission'
	});
}

export async function changeAssignment(
	uploaderId: string,
	sectionId: string,
	assignmentId: string,
	change: AssignmentChange
): Promise<AssignmentView> {
	const target = { sectionId, assignmentId };
	const fileIds = change.attachmentFileIds;
	const isWritten = fileIds
		? await writeWithAttachments(uploaderId, target, change, fileIds)
		: await writeFields(target, change);
	if (!isWritten) throw await refusalOf(target, change);
	return findAssignment(sectionId, assignmentId);
}
