import { asc, eq } from 'drizzle-orm';
import type { SectionView } from '#lib/server/access.ts';
import { GROUP_KIND, listGroups, type GroupMember } from '#lib/server/assignment-groups.ts';
import { findAssignment } from '#lib/server/assignments.ts';
import { files, submissionItems, submissions } from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { users } from '#lib/server/db/schema.ts';
import { listEnrollments } from '#lib/server/enrollment-status.ts';
import { FILE_VIEW } from '#lib/server/file-store.ts';
import { isLate } from '#lib/server/submission-state.ts';
import type { SubmissionItem } from '#lib/server/submissions.ts';

export type StatusOwner =
	| ({ kind: 'student' } & GroupMember)
	| { kind: 'group'; id: string; name: string; members: GroupMember[] };

export type SubmissionStatus = 'submitted' | 'late' | 'missing';

export type StatusRow = {
	owner: StatusOwner;
	status: SubmissionStatus;
	submittedAt: string | null;
	submittedBy: { name: string } | null;
	items: SubmissionItem[];
};

export type StatusList = {
	submissions: StatusRow[];
	ungroupedStudents: GroupMember[];
	submissionCount: number;
};

type Answer = { submittedAt: Date; senderName: string; items: SubmissionItem[] };

type Owners = { owners: StatusOwner[]; ungroupedStudents: GroupMember[] };

function selectAnswers(assignmentId: string) {
	return getDb()
		.select({
			studentId: submissions.studentId,
			groupId: submissions.groupId,
			submittedAt: submissions.submittedAt,
			senderName: users.name,
			url: submissionItems.url,
			file: FILE_VIEW
		})
		.from(submissions)
		.innerJoin(users, eq(users.id, submissions.submittedBy))
		.leftJoin(submissionItems, eq(submissionItems.submissionId, submissions.id))
		.leftJoin(files, eq(files.id, submissionItems.fileId))
		.where(eq(submissions.assignmentId, assignmentId))
		.orderBy(asc(submissions.id), asc(submissionItems.position));
}

async function answersByOwner(assignmentId: string): Promise<Map<string, Answer>> {
	const answers = new Map<string, Answer>();
	for (const row of await selectAnswers(assignmentId)) {
		const { studentId, groupId, submittedAt, senderName, url, file } = row;
		const ownerId = (studentId ?? groupId)!;
		const answer = answers.get(ownerId) ?? { submittedAt, senderName, items: [] };
		if (file) answer.items.push({ file });
		if (url) answer.items.push({ url });
		answers.set(ownerId, answer);
	}
	return answers;
}

async function groupOwners(sectionId: string, assignmentId: string): Promise<Owners> {
	const { groups, ungroupedStudents } = await listGroups({ sectionId, assignmentId });
	const owners = groups.map(({ id, name, members }): StatusOwner => {
		return { kind: 'group', id, name, members };
	});
	return { owners, ungroupedStudents };
}

async function studentOwners(section: SectionView): Promise<Owners> {
	const enrolled = await listEnrollments(section, 'active');
	const owners = enrolled.map(({ student }): StatusOwner => ({ kind: 'student', ...student }));
	return { owners, ungroupedStudents: [] };
}

function statusOf(answer: Answer | undefined, dueAt: Date): SubmissionStatus {
	if (!answer) return 'missing';
	return isLate(answer.submittedAt, dueAt) ? 'late' : 'submitted';
}

function rowOf(owner: StatusOwner, answer: Answer | undefined, dueAt: Date): StatusRow {
	return {
		owner,
		status: statusOf(answer, dueAt),
		submittedAt: answer?.submittedAt.toISOString() ?? null,
		submittedBy: answer ? { name: answer.senderName } : null,
		items: answer?.items ?? []
	};
}

export async function listSubmissionStatus(
	section: SectionView,
	assignmentId: string
): Promise<StatusList> {
	const assignment = await findAssignment(section.id, assignmentId);
	const answers = await answersByOwner(assignmentId);
	const { owners, ungroupedStudents } =
		assignment.kind === GROUP_KIND
			? await groupOwners(section.id, assignmentId)
			: await studentOwners(section);
	const dueAt = new Date(assignment.dueAt);
	return {
		submissions: owners.map((owner) => rowOf(owner, answers.get(owner.id), dueAt)),
		ungroupedStudents,
		submissionCount: answers.size
	};
}
