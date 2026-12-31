import type { AssignmentKind } from '#lib/server/db/coursework-schema.ts';

export type SubmissionState = 'open' | 'late' | 'locked' | 'graded' | 'closed' | 'ungrouped';

export type SubmissionSituation = {
	kind: AssignmentKind;
	dueAt: Date;
	closedAt: Date | null;
	groupId: string | null;
	submittedAt: Date | null;
	isGraded: boolean;
};

export function isLate(moment: Date, dueAt: Date): boolean {
	return moment > dueAt;
}

export function submissionStateAt(now: Date, situation: SubmissionSituation): SubmissionState {
	const { kind, dueAt, closedAt, groupId, submittedAt, isGraded } = situation;
	if (closedAt) return 'closed';
	if (kind === 'group' && groupId === null) return 'ungrouped';
	if (!isLate(now, dueAt)) return 'open';
	if (submittedAt && !isLate(submittedAt, dueAt)) return 'locked';
	return isGraded ? 'graded' : 'late';
}
