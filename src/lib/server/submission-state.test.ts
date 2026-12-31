import { env, exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	isLate,
	submissionStateAt,
	type SubmissionSituation
} from '#lib/server/submission-state.ts';
import {
	createAccount,
	createRecord,
	createSampleSection,
	enroll,
	ORIGIN,
	send,
	type TestAccount
} from '../../../test/setup.ts';

const DUE_AT = new Date('2090-01-05T16:59:59.999Z');
const JUST_AFTER = new Date(DUE_AT.getTime() + 1);
const JUST_BEFORE = new Date(DUE_AT.getTime() - 1);
const INDIVIDUAL: SubmissionSituation = {
	kind: 'individual',
	dueAt: DUE_AT,
	closedAt: null,
	groupId: null,
	submittedAt: null,
	isGraded: false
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

	it.each([
		['open', JUST_BEFORE, null],
		['open', DUE_AT, null],
		['open', DUE_AT, JUST_BEFORE],
		['graded', JUST_AFTER, null],
		['graded', JUST_AFTER, JUST_AFTER],
		['locked', JUST_AFTER, DUE_AT]
	])('is %s at %o when handed in at %o and graded', (state, now, submittedAt) => {
		expect(submissionStateAt(now, { ...situation, submittedAt, isGraded: true })).toBe(state);
	});

	it.each([JUST_BEFORE, JUST_AFTER])('is closed at %o once the assignment is closed', (now) => {
		const closed = { ...situation, closedAt: JUST_BEFORE };
		expect(submissionStateAt(now, closed)).toBe('closed');
		expect(submissionStateAt(now, { ...closed, submittedAt: DUE_AT })).toBe('closed');
		expect(submissionStateAt(now, { ...closed, isGraded: true })).toBe('closed');
	});
});

describe('the state of a student without a group', () => {
	it('is ungrouped before and after the deadline, unless the assignment is closed', () => {
		expect(submissionStateAt(JUST_BEFORE, UNGROUPED)).toBe('ungrouped');
		expect(submissionStateAt(JUST_AFTER, UNGROUPED)).toBe('ungrouped');
		expect(submissionStateAt(JUST_AFTER, { ...UNGROUPED, isGraded: true })).toBe('ungrouped');
		const closed = { ...UNGROUPED, closedAt: JUST_BEFORE };
		expect(submissionStateAt(JUST_AFTER, closed)).toBe('closed');
	});
});

describe('work whose last part arrives after the deadline', () => {
	const ITEMS = '"items":[{"url":"https://youtu.be/abc"}]}';
	const HOUR_MS = 60 * 60 * 1000;
	let student: TestAccount;
	let address: string;
	let dueAt: number;

	beforeEach(async () => {
		const lecturer = await createAccount('dosen.satu', 'lecturer');
		student = await createAccount('90000000001', 'student');
		const sectionId = await createSampleSection(lecturer);
		await enroll(sectionId, student.id);
		dueAt = Date.now() + HOUR_MS;
		const path = `sections/${sectionId}/assignments`;
		const sent = { title: 'Tugas', instructions: '', kind: 'individual', attachmentFileIds: [] };
		const body = { ...sent, dueAt: new Date(dueAt).toISOString() };
		address = `/api/${path}/${await createRecord(path, body, lecturer)}/submissions/mine`;
		vi.useFakeTimers({ toFake: ['Date'], now: dueAt });
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	async function trickle(revision: number | null): Promise<Response> {
		const reading = vi.spyOn(Request.prototype, 'json');
		const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
		const writer = writable.getWriter();
		const encoder = new TextEncoder();
		const headers = { cookie: student.cookie, 'content-type': 'application/json' };
		const init = { method: 'PUT', headers, body: readable };
		const response = exports.default!.fetch(`${ORIGIN}${address}`, init);
		await writer.write(encoder.encode(`{"revision":${revision},`));
		while (reading.mock.calls.length === 0) await scheduler.wait(1);
		expect(Date.now()).toBe(dueAt);
		vi.setSystemTime(dueAt + HOUR_MS);
		await writer.write(encoder.encode(ITEMS));
		await writer.close();
		return response;
	}

	it('is stored as late', async () => {
		const response = await trickle(null);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			state: 'late',
			submission: { submittedAt: new Date(dueAt + HOUR_MS).toISOString(), isLate: true }
		});
	});

	it('cannot replace work handed in on time', async () => {
		const body = { revision: null, items: [{ url: 'https://youtu.be/lama' }] };
		const first = await send('PUT', address, body, { cookie: student.cookie });
		const { submission } = await first.json<{ submission: { revision: number } }>();
		const response = await trickle(submission.revision);
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({ error: { code: 'submission_locked' } });
		expect(await env.DB.prepare('select url from submission_items').first('url')).toBe(
			'https://youtu.be/lama'
		);
	});
});
