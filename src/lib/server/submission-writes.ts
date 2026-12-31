import {
	and,
	eq,
	exists,
	gte,
	inArray,
	isNull,
	lte,
	not,
	notExists,
	or,
	sql,
	type SQL
} from 'drizzle-orm';
import { sectionNotFound } from '#lib/server/access.ts';
import { ApiError, HTTP_STATUS, validationFailed } from '#lib/server/api-error.ts';
import {
	activeEnrollmentsOf,
	isActivelyEnrolled,
	type AssignmentTarget
} from '#lib/server/assignment-groups.ts';
import {
	assignmentGroupMembers,
	assignments,
	files,
	submissionItems,
	submissions
} from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { attachFiles, isAttachableBy, purgeFiles, releaseFiles } from '#lib/server/file-store.ts';
import { isAnswerGraded } from '#lib/server/score-conditions.ts';
import type { SubmissionState } from '#lib/server/submission-state.ts';
import {
	fileIdsOf,
	isAssignmentOf,
	readSubmission,
	stateOf,
	unavailableItems,
	type SubmissionInput,
	type SubmissionRecord
} from '#lib/server/submissions.ts';

export type Sender = { target: AssignmentTarget; studentId: string; receivedAt: Date };

type Attempt = Sender & SubmissionInput & { groupId: string | null };

const FOUND = { found: sql`1` };
const REVISION_BITS = 53;

const REFUSALS: Partial<Record<SubmissionState, [code: string, message: string]>> = {
	closed: ['assignment_closed', 'The assignment takes no more submissions'],
	ungrouped: ['group_required', 'The student is in no group of this assignment'],
	locked: ['submission_locked', 'A submission handed in on time is final after the deadline'],
	graded: ['submission_graded', 'Graded work takes no submission after the deadline']
};

function conflict(code: string, message: string): ApiError {
	return new ApiError({ status: HTTP_STATUS.CONFLICT, code, message });
}

function submissionChanged(): ApiError {
	return conflict('submission_changed', 'The submission is not the one the sender has seen');
}

function uniqueRevision(): number {
	const [bits = 0n] = crypto.getRandomValues(new BigUint64Array(1));
	return Number(BigInt.asUintN(REVISION_BITS, bits));
}

function isListed(values: readonly string[]): SQL {
	return sql`(select value from json_each(${JSON.stringify(values)}))`;
}

function ownSubmission({ target, studentId, groupId }: Attempt, condition?: SQL) {
	const isOwn = groupId ? eq(submissions.groupId, groupId) : eq(submissions.studentId, studentId);
	return getDb()
		.select({ id: submissions.id })
		.from(submissions)
		.where(and(eq(submissions.assignmentId, target.assignmentId), isOwn, condition));
}

function isMember({ target, studentId, groupId }: Attempt): SQL | undefined {
	if (!groupId) return undefined;
	const membership = and(
		eq(assignmentGroupMembers.assignmentId, target.assignmentId),
		eq(assignmentGroupMembers.studentId, studentId),
		eq(assignmentGroupMembers.groupId, groupId)
	);
	return exists(getDb().select(FOUND).from(assignmentGroupMembers).where(membership));
}

function isAccepting(attempt: Attempt): SQL {
	const { target, studentId, groupId, receivedAt } = attempt;
	const isGraded = isAnswerGraded(target, groupId ? { groupId } : { studentId });
	const onTime = ownSubmission(attempt, lte(submissions.submittedAt, assignments.dueAt));
	const condition = and(
		isAssignmentOf(target),
		eq(assignments.kind, groupId ? 'group' : 'individual'),
		isNull(assignments.closedAt),
		or(gte(assignments.dueAt, receivedAt), and(notExists(onTime), not(isGraded)))
	);
	return exists(getDb().select(FOUND).from(assignments).where(condition));
}

function usableFiles(attempt: Attempt) {
	const submitted = getDb()
		.select({ fileId: submissionItems.fileId })
		.from(submissionItems)
		.where(inArray(submissionItems.submissionId, ownSubmission(attempt)));
	const isKept = and(eq(files.state, 'attached'), inArray(files.id, submitted));
	const isSent = sql`${files.id} in ${isListed(fileIdsOf(attempt.items))}`;
	return getDb()
		.select({ id: files.id })
		.from(files)
		.where(and(isSent, or(isAttachableBy(attempt.studentId), isKept)));
}

function isAllowed(attempt: Attempt): SQL | undefined {
	const { target, studentId, items } = attempt;
	return and(
		isActivelyEnrolled(target.sectionId, studentId),
		isAccepting(attempt),
		isMember(attempt),
		sql`(select count(*) from ${usableFiles(attempt)}) = ${fileIdsOf(items).length}`
	);
}

function insertSubmission(attempt: Attempt, revision: number) {
	const { target, studentId, groupId, receivedAt } = attempt;
	const owner = sql`${groupId ? null : studentId}, ${groupId}`;
	const isFirst = notExists(ownSubmission(attempt));
	return getDb()
		.insert(submissions)
		.select(
			sql`select ${crypto.randomUUID()}, ${target.assignmentId}, ${owner}, ${studentId}, ${receivedAt.getTime()}, ${revision} where ${and(isFirst, isAllowed(attempt))}`
		)
		.returning({ id: submissions.id });
}

function updateSubmission(attempt: Attempt, seen: number, revision: number) {
	const isSeen = inArray(submissions.id, ownSubmission(attempt, eq(submissions.revision, seen)));
	return getDb()
		.update(submissions)
		.set({ submittedBy: attempt.studentId, submittedAt: attempt.receivedAt, revision })
		.where(and(isSeen, isAllowed(attempt)))
		.returning({ id: submissions.id });
}

async function write(attempt: Attempt): Promise<boolean> {
	const db = getDb();
	const { studentId, items } = attempt;
	const fileIds = fileIdsOf(items);
	const revision = uniqueRevision();
	const written = ownSubmission(attempt, eq(submissions.revision, revision));
	const isOfWritten = inArray(submissionItems.submissionId, written);
	const filesOfWritten = db
		.select({ fileId: submissionItems.fileId })
		.from(submissionItems)
		.where(isOfWritten);
	const isDropped = sql`${files.id} not in ${isListed(fileIds)}`;
	const [stored, released] = await db.batch([
		attempt.revision === null
			? insertSubmission(attempt, revision)
			: updateSubmission(attempt, attempt.revision, revision),
		releaseFiles(filesOfWritten, isDropped),
		db.delete(submissionItems).where(isOfWritten),
		db
			.insert(submissionItems)
			.select(
				sql`select written.id, item.key, item.value ->> 'fileId', item.value ->> 'url' from ${written} as written, json_each(${JSON.stringify(items)}) as item`
			),
		attachFiles(fileIds, studentId, inArray(files.id, filesOfWritten))
	]);
	await purgeFiles(released.map(({ id }) => id));
	return stored.length > 0;
}

async function refusalOf(attempt: Attempt): Promise<ApiError> {
	const { target, studentId, groupId, items, receivedAt } = attempt;
	const [enrollment] = await activeEnrollmentsOf(target.sectionId, studentId);
	if (!enrollment) return sectionNotFound();
	const current = await readSubmission(target, studentId);
	const refusal = REFUSALS[stateOf(current, receivedAt)];
	if (refusal) return conflict(...refusal);
	const isSeen = (current.submission?.revision ?? null) === attempt.revision;
	if (!isSeen || (current.group?.id ?? null) !== groupId) return submissionChanged();
	const usable = await usableFiles(attempt);
	const fields = unavailableItems(
		items,
		usable.map(({ id }) => id)
	);
	return fields.length > 0 ? validationFailed(fields) : submissionChanged();
}

export async function submit(sender: Sender, input: SubmissionInput): Promise<SubmissionRecord> {
	const { target, studentId } = sender;
	const { kind, group } = await readSubmission(target, studentId);
	const { groupId = group?.id ?? null } = input;
	const attempt = { ...sender, ...input, groupId };
	const isPlaced = kind === 'individual' || group !== null;
	const isWritten = isPlaced && (await write(attempt));
	if (!isWritten) throw await refusalOf(attempt);
	return readSubmission(target, studentId);
}
