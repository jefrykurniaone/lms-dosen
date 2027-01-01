import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	ScoreQueue,
	shownCellOf,
	type QueuedScore,
	type QueuedScores,
	type RefusedScore
} from '#lib/scoring/score-queue.ts';
import {
	cellOf,
	sheetOf,
	withSaved,
	type SavedScore,
	type ScoreSheet,
	type ScoreTarget
} from '#lib/scoring/score-sheet.ts';

type Sent = {
	path: string;
	body: { value: number | null; groupId?: string | null };
	accept: (effective?: number | null) => Promise<void>;
	refuse: (code: string, status?: number) => Promise<void>;
	lose: () => Promise<void>;
};

const BASE = '/api/sections/kelas/assessments/esai';
const CONFLICT = 409;
const [ADA, BIMA, CITRA] = ['ada', 'bima', 'citra'].map((studentId) => ({
	assessmentId: 'esai',
	studentId
})) as [Position, Position, Position];
type Position = { assessmentId: string; studentId: string };
const GROUP: ScoreTarget = { kind: 'group', assessmentId: 'esai', groupId: 'alfa' };

const student = ({ studentId }: Position, groupId: string | null = null): ScoreTarget => ({
	kind: 'student',
	assessmentId: 'esai',
	studentId,
	groupId
});

function freshSheet(own: Record<string, number> = {}, group: Record<string, number> = {}) {
	return sheetOf({
		scheme: { revision: 1, components: [], rubricMinimums: [], letterGrades: [] },
		parallelSections: [],
		students: [],
		groups: [{ id: 'alfa', assessmentId: 'esai', name: 'Alfa', studentIds: ['ada', 'bima'] }],
		scores: { esai: own },
		groupScores: { esai: group }
	})!;
}

let sheet: ScoreSheet;
let queued: QueuedScores;
let sent: Sent[];
let saved: SavedScore[];
let failed: QueuedScore[];
let refused: RefusedScore[];
let queue: ScoreQueue;

const settle = () => new Promise<void>((resolve) => setTimeout(resolve));
const valueOf = (position: Position) => shownCellOf(sheet, queued, position).value;
const stored = (position: Position) => cellOf(sheet, position).effective;

function receive(path: string, init: { body: string }): Promise<Response> {
	const { promise, resolve, reject } = Promise.withResolvers<Response>();
	const body = JSON.parse(init.body) as Sent['body'];
	sent.push({
		path: path.replace(BASE, ''),
		body,
		accept: (effective = body.value) => {
			const score = { value: body.value, effective };
			resolve(Response.json({ score, groupScore: { value: body.value } }));
			return settle();
		},
		refuse: (code, status = CONFLICT) => {
			resolve(Response.json({ error: { code, status, message: code, fields: [] } }, { status }));
			return settle();
		},
		lose: () => {
			reject(new TypeError('offline'));
			return settle();
		}
	});
	return promise;
}

beforeEach(() => {
	sheet = freshSheet();
	queued = new Map();
	[sent, saved, failed, refused] = [[], [], [], []];
	vi.stubGlobal('fetch', receive);
	queue = new ScoreQueue({
		sectionId: 'kelas',
		sheet: () => sheet,
		onchange: (latest) => (queued = latest),
		onsaved: (score) => {
			saved.push(score);
			sheet = withSaved(sheet, score);
		},
		onfailed: (score) => failed.push(score),
		onrefused: (score) => refused.push(score)
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('one cell', () => {
	it('sends one request at a time and then only the last number', async () => {
		for (const value of [10, 20, 30]) queue.save(student(CITRA), value);
		expect(sent.map(({ body }) => body.value)).toEqual([10]);
		expect(valueOf(CITRA)).toBe(30);

		await sent[0]!.accept();
		expect(sent.map(({ body }) => body.value)).toEqual([10, 30]);
		expect(valueOf(CITRA)).toBe(30);

		await sent[1]!.accept();
		expect([stored(CITRA), queued.size, sent.length]).toEqual([30, 0, 2]);
	});

	it('sends the old number again when it was typed after a newer one', async () => {
		sheet = freshSheet({ citra: 70 });
		queue.save(student(CITRA), 80);
		queue.save(student(CITRA), 70);
		await sent[0]!.accept();
		await sent[1]!.accept();
		expect([sent[1]!.body.value, stored(CITRA), queued.size]).toEqual([70, 70, 0]);
	});

	it('does not repeat a number that has just been saved', async () => {
		for (const value of [80, 70, 80]) queue.save(student(CITRA), value);
		await sent[0]!.accept();
		expect([sent.length, queued.size]).toEqual([1, 0]);
	});

	it('keeps a number that failed until it is sent again', async () => {
		sheet = freshSheet({ citra: 70 });
		queue.save(student(CITRA), 80);
		await sent[0]!.lose();
		expect(shownCellOf(sheet, queued, CITRA)).toMatchObject({
			value: 80,
			failure: 'network_error',
			isSaving: false
		});
		expect([stored(CITRA), failed.length, sent.length]).toEqual([70, 1, 1]);

		queue.retry(student(CITRA));
		expect(shownCellOf(sheet, queued, CITRA)).toMatchObject({ failure: null, isSaving: true });
		await sent[1]!.accept();
		expect([stored(CITRA), queued.size]).toEqual([80, 0]);
	});

	it('forgets a failure once a newer number was typed', async () => {
		queue.save(student(CITRA), 80);
		queue.save(student(CITRA), 90);
		await sent[0]!.lose();
		expect([failed.length, sent.length, sent[1]?.body.value]).toEqual([0, 2, 90]);
		await sent[1]!.accept();
		expect([stored(CITRA), queued.size]).toEqual([90, 0]);
	});

	it('goes back to the stored number when a failure is discarded', async () => {
		sheet = freshSheet({ citra: 70 });
		queue.save(student(CITRA), 80);
		await sent[0]!.lose();
		queue.discard(student(CITRA));
		expect([valueOf(CITRA), queued.size, sent.length]).toEqual([70, 0, 1]);
	});
});

describe('several cells', () => {
	it('keeps each number when the answers arrive in reverse', async () => {
		queue.save(student(ADA), 10);
		queue.save(student(CITRA), 20);
		await sent[1]!.accept();
		expect([stored(CITRA), valueOf(ADA), queued.size]).toEqual([20, 10, 1]);
		await sent[0]!.accept();
		expect([stored(CITRA), stored(ADA), queued.size]).toEqual([20, 10, 0]);
	});

	it('is settled when nothing is on its way, and only saved without a failure', async () => {
		queue.save(student(ADA), 10);
		queue.save(student(CITRA), 20);
		const isSaved = queue.settled();
		await sent[0]!.accept();
		await sent[1]!.lose();
		expect(await isSaved).toBe(false);

		queue.retryAll();
		expect(sent).toHaveLength(3);
		await sent[2]!.accept();
		expect(await queue.settled()).toBe(true);
	});

	it('keeps what was saved while the table was being read again', async () => {
		const answer = Promise.withResolvers<ScoreSheet>();
		const read = queue.read(() => answer.promise);
		queue.save(student(CITRA), 20);
		await sent[0]!.accept();
		answer.resolve(freshSheet());
		expect(cellOf((await read)!, CITRA).effective).toBe(20);

		const later = await queue.read(() => Promise.resolve(freshSheet()));
		expect(cellOf(later!, CITRA).effective).toBeNull();
	});
});

describe('groups', () => {
	it('sends the number of a member as the score of the group', async () => {
		const { target } = shownCellOf(sheet, queued, ADA);
		queue.save(target, 80);
		expect(sent[0]).toMatchObject({ path: '/group-scores/alfa', body: { value: 80 } });
		expect([valueOf(BIMA), shownCellOf(sheet, queued, BIMA).isOverride]).toEqual([80, false]);
		await sent[0]!.accept();
		expect([stored(ADA), stored(BIMA), stored(CITRA)]).toEqual([80, 80, null]);
	});

	it('sends the number of an override for that member only', async () => {
		sheet = freshSheet({ bima: 60 }, { alfa: 80 });
		const { target, isOverride } = shownCellOf(sheet, queued, BIMA);
		expect(isOverride).toBe(true);
		queue.save(target, 65);
		expect(sent[0]).toMatchObject({ path: '/scores/bima', body: { value: 65, groupId: 'alfa' } });
		await sent[0]!.accept();
		expect([stored(ADA), stored(BIMA)]).toEqual([80, 65]);
	});

	it('starts an override from the group score', async () => {
		sheet = freshSheet({}, { alfa: 80 });
		expect(queue.distinguish(ADA)).toBe(true);
		expect(sent[0]).toMatchObject({ path: '/scores/ada', body: { value: 80, groupId: 'alfa' } });
		expect(shownCellOf(sheet, queued, ADA).target).toEqual(student(ADA, 'alfa'));
		await sent[0]!.accept();

		queue.save(GROUP, 90);
		await sent[1]!.accept();
		expect([stored(ADA), stored(BIMA)]).toEqual([80, 90]);
	});

	it('distinguishes nobody without a group score, a group, or twice', () => {
		expect(queue.distinguish(ADA)).toBe(false);
		sheet = freshSheet({ bima: 60, citra: 50 }, { alfa: 80 });
		expect([queue.distinguish(BIMA), queue.distinguish(CITRA)]).toEqual([false, false]);
		expect(sent).toHaveLength(0);
	});

	it('gives a member the group score back', async () => {
		sheet = freshSheet({ bima: 60 }, { alfa: 80 });
		expect([queue.restore(ADA), queue.restore(CITRA), queue.restore(BIMA)]).toEqual([
			false,
			false,
			true
		]);
		expect(sent[0]?.body).toEqual({ value: null, groupId: 'alfa' });
		await sent[0]!.accept(85);
		expect([stored(ADA), stored(BIMA), saved.length]).toEqual([85, 85, 1]);
	});
});

describe('a table that is out of date', () => {
	it.each(['group_changed', 'group_not_found', 'student_not_found', 'assessment_not_found'])(
		'hands back the number after %s instead of keeping it',
		async (code) => {
			sheet = freshSheet({ ada: 70 });
			queue.save(student(ADA, 'alfa'), 80);
			await sent[0]!.refuse(code);
			expect(refused).toEqual([{ target: student(ADA, 'alfa'), value: 80, code }]);
			expect([valueOf(ADA), queued.size, failed.length, sent.length]).toEqual([70, 0, 0, 1]);
		}
	);

	it('keeps the number for any other refusal', async () => {
		queue.save(student(ADA), 80);
		await sent[0]!.refuse('unauthenticated', 401);
		expect([valueOf(ADA), refused.length, failed[0]?.failure]).toEqual([80, 0, 'unauthenticated']);
	});
});
