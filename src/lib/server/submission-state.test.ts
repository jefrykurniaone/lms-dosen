import { describe, expect, it } from 'vitest';
import {
	isLate,
	submissionStateAt,
	type SubmissionSituation
} from '#lib/server/submission-state.ts';

const DUE_AT = new Date('2090-01-05T16:59:59.999Z');
const JUST_AFTER = new Date(DUE_AT.getTime() + 1);
const JUST_BEFORE = new Date(DUE_AT.getTime() - 1);
const INDIVIDUAL: SubmissionSituation = {
	kind: 'individual',
	dueAt: DUE_AT,
	closedAt: null,
	groupId: null,
	submittedAt: null
};
const UNGROUPED: SubmissionSituation = { ...INDIVIDUAL, kind: 'group' };
const GROUPED: SubmissionSituation = { ...UNGROUPED, groupId: 'kelompok' };

describe('isLate', () => {
	it('starts one millisecond after the deadline', () => {
		expect([JUST_BEFORE, DUE_AT, JUST_AFTER].map((moment) => isLate(moment, DUE_AT))).toEqual([
			false,
			false,
			true
		]);
	});
});

describe.each([
	['an individual', INDIVIDUAL],
	['a grouped', GROUPED]
])('the state of %s submission', (_name, situation) => {
	it.each([
		['open', JUST_BEFORE, null],
		['open', DUE_AT, null],
		['open', DUE_AT, JUST_BEFORE],
		['late', JUST_AFTER, null],
		['late', JUST_AFTER, JUST_AFTER],
		['locked', JUST_AFTER, DUE_AT],
		['locked', JUST_AFTER, JUST_BEFORE]
	])('is %s at %o when handed in at %o', (state, now, submittedAt) => {
		expect(submissionStateAt(now, { ...situation, submittedAt })).toBe(state);
	});

	it.each([JUST_BEFORE, JUST_AFTER])('is closed at %o once the assignment is closed', (now) => {
		const closed = { ...situation, closedAt: JUST_BEFORE };
		expect(submissionStateAt(now, closed)).toBe('closed');
		expect(submissionStateAt(now, { ...closed, submittedAt: DUE_AT })).toBe('closed');
	});
});

describe('the state of a student without a group', () => {
	it('is ungrouped before and after the deadline, unless the assignment is closed', () => {
		expect(submissionStateAt(JUST_BEFORE, UNGROUPED)).toBe('ungrouped');
		expect(submissionStateAt(JUST_AFTER, UNGROUPED)).toBe('ungrouped');
		const closed = { ...UNGROUPED, closedAt: JUST_BEFORE };
		expect(submissionStateAt(JUST_AFTER, closed)).toBe('closed');
	});
});
