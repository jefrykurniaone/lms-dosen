import type { AssignmentKind } from '#lib/server/db/coursework-schema.ts';

export type SubmissionState = 'open' | 'late' | 'locked' | 'closed' | 'ungrouped';

export type SubmissionSituation = {
	kind: AssignmentKind;
	dueAt: Date;
	closedAt: Date | null;
	groupId: string | null;
	submittedAt: Date | null;
};

export function isLate(moment: Date, dueAt: Date): boolean {
	return moment > dueAt;
}

export function submissionStateAt(now: Date, situation: SubmissionSituation): SubmissionState {
	const { kind, dueAt, closedAt, groupId, submittedAt } = situation;
	if (closedAt) return 'closed';
	if (kind === 'group' && groupId === null) return 'ungrouped';
	if (!isLate(now, dueAt)) return 'open';
	return submittedAt && !isLate(submittedAt, dueAt) ? 'locked' : 'late';
}
