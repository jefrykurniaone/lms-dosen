import { and, eq, or, sql, type SQL } from 'drizzle-orm';
import { ITEMS_PER_SUBMISSION } from '#lib/file-rules.ts';
import {
	ApiError,
	HTTP_STATUS,
	validationFailed,
	type ApiErrorField
} from '#lib/server/api-error.ts';
import type { AssignmentTarget } from '#lib/server/assignment-groups.ts';
import {
	assignmentGroupMembers,
	assignmentGroups,
	assignments,
	files,
	submissionItems,
	submissions,
	type AssignmentKind
} from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { enrollments, users } from '#lib/server/db/schema.ts';
import { FILE_VIEW, type FileView } from '#lib/server/file-store.ts';
import { isAnswerGraded } from '#lib/server/score-conditions.ts';
import { isLate, submissionStateAt, type SubmissionState } from '#lib/server/submission-state.ts';
import { youtubeLinkOf } from '#lib/youtube-link.ts';

export type SubmissionItem = { file: FileView } | { url: string };

export type SubmissionView = {
	revision: number;
	submittedAt: string;
	isLate: boolean;
	submittedBy: { name: string };
	items: SubmissionItem[];
};

export type OwnSubmission = {
	state: SubmissionState;
	group: { id: string; name: string; members: { name: string }[] } | null;
	submission: SubmissionView | null;
};

export type SentItem = { fileId: string } | { url: string };

export type SubmissionInput = {
	revision: number | null;
	groupId?: string | null;
	items: SentItem[];
};

export type SubmissionRecord = {
	kind: AssignmentKind;
	dueAt: Date;
	closedAt: Date | null;
	group: { id: string; name: string; members: { name: string }[] } | null;
	submission: (Omit<SubmissionView, 'submittedAt' | 'isLate'> & { submittedAt: Date }) | null;
	isGraded: boolean;
};

const ITEMS_FIELD = 'items';
const REVISION_FIELD = 'revision';
const GROUP_FIELD = 'groupId';
const REQUIRED = 'required';
const INVALID = 'invalid';

export function isAssignmentOf({ sectionId, assignmentId }: AssignmentTarget): SQL | undefined {
	return and(eq(assignments.id, assignmentId), eq(assignments.sectionId, sectionId));
}

function listProblem(items: unknown): string | null {
	if (!Array.isArray(items) || items.length === 0) return REQUIRED;
	return items.length > ITEMS_PER_SUBMISSION ? 'too_many' : null;
}

function readRevision(revision: unknown): number | null {
	if (revision === null || Number.isSafeInteger(revision)) return revision as number | null;
	const code = revision === undefined ? REQUIRED : INVALID;
	throw validationFailed([{ field: REVISION_FIELD, code }]);
}

function readSeenGroup(groupId: unknown): string | null | undefined {
	if (groupId === undefined || groupId === null) return groupId;
	if (typeof groupId === 'string' && groupId !== '') return groupId;
	throw validationFailed([{ field: GROUP_FIELD, code: INVALID }]);
}

function readItem(sent: unknown): SentItem | null {
	const { fileId, url } = (sent ?? {}) as Record<string, unknown>;
	if (fileId === undefined && typeof url === 'string') {
		const address = youtubeLinkOf(url);
		return address ? { url: address } : null;
	}
	const isFile = url === undefined && typeof fileId === 'string' && fileId !== '';
	return isFile ? { fileId } : null;
}

export function fileIdsOf(items: readonly SentItem[]): string[] {
	return items.flatMap((item) => ('fileId' in item ? [item.fileId] : []));
}

export function readSubmissionInput(body: unknown): SubmissionInput {
	const sent = (body ?? {}) as Record<string, unknown>;
	const revision = readRevision(sent.revision);
	const groupId = readSeenGroup(sent.groupId);
	const code = listProblem(sent.items);
	if (code) throw validationFailed([{ field: ITEMS_FIELD, code }]);
	const items = (sent.items as unknown[]).map(readItem);
	const named = items.map((item) => (item && 'fileId' in item ? item.fileId : null));
	const fields = items.flatMap((item, index): ApiErrorField[] => {
		const field = `${ITEMS_FIELD}.${index}`;
		if (!item) return [{ field, code: INVALID }];
		const isRepeated = named[index] !== null && named.indexOf(named[index]!) < index;
		return isRepeated ? [{ field, code: 'duplicate' }] : [];
	});
	if (fields.length > 0) throw validationFailed(fields);
	return { revision, groupId, items: items as SentItem[] };
}

export function unavailableItems(
	items: readonly SentItem[],
	usableIds: readonly string[]
): ApiErrorField[] {
	return items.flatMap((item, index) => {
		const isUsable = !('fileId' in item) || usableIds.includes(item.fileId);
		return isUsable ? [] : [{ field: `${ITEMS_FIELD}.${index}`, code: 'unavailable' }];
	});
}

function membersOf(json: string): { name: string }[] {
	const members = JSON.parse(json) as { username: string; name: string }[];
	members.sort((one, other) => (one.username < other.username ? -1 : 1));
	return members.map(({ name }) => ({ name }));
}

function itemsOf(json: string): SubmissionItem[] {
	const placed = JSON.parse(json) as { position: number; item: SubmissionItem }[];
	placed.sort((one, other) => one.position - other.position);
	return placed.map(({ item }) => item);
}

function membersOfGroup(): SQL<{ name: string }[]> {
	const isActive = and(
		eq(enrollments.studentId, users.id),
		eq(enrollments.sectionId, assignments.sectionId),
		eq(enrollments.status, 'active')
	);
	const isMember = and(
		eq(assignmentGroupMembers.groupId, assignmentGroups.id),
		eq(assignmentGroupMembers.studentId, users.id)
	);
	return sql<string>`(select json_group_array(json_object('username', ${users.username}, 'name', ${users.name})) from ${assignmentGroupMembers} inner join ${users} on ${isMember} inner join ${enrollments} on ${isActive})`.mapWith(
		membersOf
	);
}

function itemsOfSubmission(): SQL<SubmissionItem[]> {
	const { id, name, format, sizeBytes } = FILE_VIEW;
	const file = sql`json_object('id', ${id}, 'name', ${name}, 'format', ${format}, 'sizeBytes', ${sizeBytes})`;
	const item = sql`case when ${submissionItems.url} is null then json_object('file', ${file}) else json_object('url', ${submissionItems.url}) end`;
	return sql<string>`(select json_group_array(json_object('position', ${submissionItems.position}, 'item', json(${item}))) from ${submissionItems} left join ${files} on ${files.id} = ${submissionItems.fileId} where ${submissionItems.submissionId} = ${submissions.id})`.mapWith(
		itemsOf
	);
}

function isRecordGraded(target: AssignmentTarget, studentId: string): SQL<boolean> {
	const isOwnGraded = isAnswerGraded(target, { studentId });
	const isGroupGraded = isAnswerGraded(target, { groupId: assignmentGroups.id });
	return sql`(${isOwnGraded} or ${isGroupGraded})`.mapWith(Boolean);
}

function selectRecord(target: AssignmentTarget, studentId: string) {
	const isMembership = and(
		eq(assignments.kind, 'group'),
		eq(assignmentGroupMembers.assignmentId, assignments.id),
		eq(assignmentGroupMembers.studentId, studentId)
	);
	const isOwn = or(
		eq(submissions.groupId, assignmentGroups.id),
		and(eq(assignments.kind, 'individual'), eq(submissions.studentId, studentId))
	);
	return getDb()
		.select({
			kind: assignments.kind,
			dueAt: assignments.dueAt,
			closedAt: assignments.closedAt,
			groupId: assignmentGroups.id,
			groupName: assignmentGroups.name,
			members: membersOfGroup(),
			revision: submissions.revision,
			submittedAt: submissions.submittedAt,
			senderName: users.name,
			items: itemsOfSubmission(),
			isGraded: isRecordGraded(target, studentId)
		})
		.from(assignments)
		.leftJoin(assignmentGroupMembers, isMembership)
		.leftJoin(assignmentGroups, eq(assignmentGroups.id, assignmentGroupMembers.groupId))
		.leftJoin(submissions, and(eq(submissions.assignmentId, assignments.id), isOwn))
		.leftJoin(users, eq(users.id, submissions.submittedBy))
		.where(isAssignmentOf(target));
}

export async function readSubmission(
	target: AssignmentTarget,
	studentId: string
): Promise<SubmissionRecord> {
	const [row] = await selectRecord(target, studentId);
	if (!row) {
		throw new ApiError({
			status: HTTP_STATUS.NOT_FOUND,
			code: 'assignment_not_found',
			message: 'This section has no such assignment'
		});
	}
	const { kind, dueAt, closedAt, groupId, groupName, members } = row;
	const { revision, submittedAt, senderName, items, isGraded } = row;
	const isSubmitted = revision !== null && submittedAt !== null && senderName !== null;
	return {
		kind,
		dueAt,
		closedAt,
		group: groupId && groupName ? { id: groupId, name: groupName, members } : null,
		submission: isSubmitted
			? { revision, submittedAt, submittedBy: { name: senderName }, items }
			: null,
		isGraded
	};
}

export function stateOf(record: SubmissionRecord, now: Date): SubmissionState {
	return submissionStateAt(now, {
		...record,
		groupId: record.group?.id ?? null,
		submittedAt: record.submission?.submittedAt ?? null
	});
}

export function ownSubmissionOf(record: SubmissionRecord, now: Date): OwnSubmission {
	const { group, submission, dueAt } = record;
	return {
		state: stateOf(record, now),
		group,
		submission: submission && {
			...submission,
			submittedAt: submission.submittedAt.toISOString(),
			isLate: isLate(submission.submittedAt, dueAt)
		}
	};
}
