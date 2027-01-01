import { and, eq, exists, inArray, not, sql, type SQL } from 'drizzle-orm';
import { ApiError, HTTP_STATUS, validationFailed } from '#lib/server/api-error.ts';
import type { AssignmentTarget } from '#lib/server/assignment-groups.ts';
import { assignmentScored, findAssignment, hasScores } from '#lib/server/assignments.ts';
import {
	assignmentAttachments,
	assignmentGroups,
	assignments,
	submissionItems,
	submissions
} from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { purgeFiles, releaseFiles } from '#lib/server/file-store.ts';
import { isAssignmentScored } from '#lib/server/score-conditions.ts';
import { isAssignmentOf } from '#lib/server/submissions.ts';

const COUNT_FIELD = 'submissionCount';
const COUNT_TEXT = /^\d{1,9}$/;
const CLAIMED_AT = new Date(0);

export function readSubmissionCount(query: URLSearchParams): number {
	const sent = query.get(COUNT_FIELD);
	if (sent !== null && COUNT_TEXT.test(sent)) return Number(sent);
	const code = sent === null ? 'required' : 'invalid';
	throw validationFailed([{ field: COUNT_FIELD, code }]);
}

function claim(target: AssignmentTarget, seenCount: number) {
	const isSeenCount = sql`(select count(*) from ${submissions} where ${submissions.assignmentId} = ${target.assignmentId}) = ${seenCount}`;
	return getDb()
		.update(assignments)
		.set({ updatedAt: CLAIMED_AT })
		.where(and(isAssignmentOf(target), isSeenCount, not(isAssignmentScored(target))));
}

function isClaimed({ assignmentId }: AssignmentTarget): SQL {
	const claimed = and(eq(assignments.id, assignmentId), eq(assignments.updatedAt, CLAIMED_AT));
	return exists(
		getDb()
			.select({ found: sql`1` })
			.from(assignments)
			.where(claimed)
	);
}

function attachmentFilesOf({ assignmentId }: AssignmentTarget) {
	return getDb()
		.select({ fileId: assignmentAttachments.fileId })
		.from(assignmentAttachments)
		.where(eq(assignmentAttachments.assignmentId, assignmentId));
}

function submittedFilesOf({ assignmentId }: AssignmentTarget) {
	const db = getDb();
	const answered = db
		.select({ id: submissions.id })
		.from(submissions)
		.where(eq(submissions.assignmentId, assignmentId));
	return db
		.select({ fileId: submissionItems.fileId })
		.from(submissionItems)
		.where(inArray(submissionItems.submissionId, answered));
}

async function refusalOf(target: AssignmentTarget): Promise<ApiError> {
	await findAssignment(target.sectionId, target.assignmentId);
	if (await hasScores(target)) return assignmentScored();
	return new ApiError({
		status: HTTP_STATUS.CONFLICT,
		code: 'submissions_changed',
		message: 'The assignment no longer has the number of submissions that was sent'
	});
}

export async function deleteAssignment(target: AssignmentTarget, seenCount: number): Promise<void> {
	const db = getDb();
	const { assignmentId } = target;
	const isDeletable = isClaimed(target);
	const [, attached, submitted, , , , deleted] = await db.batch([
		claim(target, seenCount),
		releaseFiles(attachmentFilesOf(target), isDeletable),
		releaseFiles(submittedFilesOf(target), isDeletable),
		db.delete(submissions).where(and(eq(submissions.assignmentId, assignmentId), isDeletable)),
		db
			.delete(assignmentGroups)
			.where(and(eq(assignmentGroups.assignmentId, assignmentId), isDeletable)),
		db
			.delete(assignmentAttachments)
			.where(and(eq(assignmentAttachments.assignmentId, assignmentId), isDeletable)),
		db
			.delete(assignments)
			.where(and(eq(assignments.id, assignmentId), isDeletable))
			.returning({ id: assignments.id })
	]);
	if (deleted.length === 0) throw await refusalOf(target);
	await purgeFiles([...attached, ...submitted].map(({ id }) => id));
}
