import { apiRequest } from '#lib/api-client.ts';
import { failureCode } from '#lib/auth-client.ts';
import {
	cellOf,
	type AssessmentColumn,
	type CellPosition,
	type SavedScore,
	type ScoreSheet,
	type ScoreTarget,
	type StudentTarget,
	withSaved
} from '#lib/scoring/score-sheet.ts';
import type { ParsedHundredths } from '#lib/scoring/score-text.ts';

export type QueuedScore = { target: ScoreTarget; value: number | null; failure: string | null };

export type QueuedScores = ReadonlyMap<string, QueuedScore>;

export type RefusedScore = { target: ScoreTarget; value: number | null; code: string };

export type ShownScore = {
	target: ScoreTarget;
	value: number | null;
	failure: string | null;
	isSaving: boolean;
};

export type ShownCell = ShownScore & { isOverride: boolean };

export type ScoreQueueOptions = {
	sectionId: string;
	sheet: () => ScoreSheet | null;
	onchange: (queued: QueuedScores) => void;
	onsaved: (saved: SavedScore) => void;
	onfailed: (failed: QueuedScore) => void;
	onrefused: (refused: RefusedScore) => void;
};

export type ScoreControls = {
	sectionId: string;
	queue: ScoreQueue;
	reload: () => Promise<boolean>;
	inputId: (position: CellPosition) => string;
	focusCell: (position: CellPosition) => Promise<void>;
	activate: (position: CellPosition) => void;
	type: (position: CellPosition, draft: ParsedHundredths | null) => void;
	move: (position: CellPosition, step: 1 | -1) => void;
	openDetail: (studentId: string, returnTo: string) => void;
	closeDetail: () => void;
	edit: (assessment: AssessmentColumn, returnTo: string) => void;
};

const STALE_TABLE_CODES = new Set([
	'group_changed',
	'group_not_found',
	'student_not_found',
	'assessment_not_found'
]);

export function keyOf(target: ScoreTarget): string {
	const ownerId = target.kind === 'group' ? target.groupId : target.studentId;
	return `${target.kind}/${target.assessmentId}/${ownerId}`;
}

function personalTargetOf(sheet: ScoreSheet, position: CellPosition): StudentTarget {
	const { assessmentId, studentId } = position;
	const groupId = cellOf(sheet, position).group?.id ?? null;
	return { kind: 'student', assessmentId, studentId, groupId };
}

export function targetOf(
	sheet: ScoreSheet,
	queued: QueuedScores,
	position: CellPosition
): ScoreTarget {
	const { group, isOverride } = cellOf(sheet, position);
	const personal = personalTargetOf(sheet, position);
	if (!group || isOverride || queued.has(keyOf(personal))) return personal;
	return { kind: 'group', assessmentId: position.assessmentId, groupId: group.id };
}

function storedValueOf(sheet: ScoreSheet, target: ScoreTarget): number | null {
	if (target.kind === 'student') return cellOf(sheet, target).effective;
	return sheet.groupScores[target.assessmentId]?.[target.groupId] ?? null;
}

export function shownScoreOf(
	sheet: ScoreSheet,
	queued: QueuedScores,
	target: ScoreTarget
): ShownScore {
	const entry = queued.get(keyOf(target));
	if (!entry) {
		return { target, value: storedValueOf(sheet, target), failure: null, isSaving: false };
	}
	const { value, failure } = entry;
	return { target, value, failure, isSaving: failure === null };
}

export function shownCellOf(
	sheet: ScoreSheet,
	queued: QueuedScores,
	position: CellPosition
): ShownCell {
	const target = targetOf(sheet, queued, position);
	const isOverride = target.kind === 'student' && target.groupId !== null;
	return { ...shownScoreOf(sheet, queued, target), isOverride };
}

async function write(
	sectionId: string,
	{ target, value }: QueuedScore
): Promise<SavedScore['effective']> {
	const base = `/api/sections/${sectionId}/assessments/${target.assessmentId}`;
	if (target.kind === 'group') {
		const path = `${base}/group-scores/${target.groupId}`;
		await apiRequest(path, { method: 'PUT', body: { value } });
		return value;
	}
	const { studentId, groupId } = target;
	const { score } = await apiRequest<{ score: { effective: number | null } }>(
		`${base}/scores/${studentId}`,
		{ method: 'PUT', body: { value, groupId } }
	);
	return score.effective;
}

export class ScoreQueue {
	readonly #options: ScoreQueueOptions;
	readonly #queued = new Map<string, QueuedScore>();
	readonly #sending = new Map<string, Promise<void>>();
	readonly #readings = new Set<SavedScore[]>();

	constructor(options: ScoreQueueOptions) {
		this.#options = options;
	}

	save(target: ScoreTarget, value: number | null): void {
		const key = keyOf(target);
		this.#put({ target, value, failure: null });
		if (!this.#sending.has(key)) this.#sending.set(key, this.#sendLatest(key));
	}

	distinguish(position: CellPosition): boolean {
		const sheet = this.#options.sheet();
		if (!sheet) return false;
		const { target, value } = shownCellOf(sheet, this.#queued, position);
		if (target.kind !== 'group' || value === null) return false;
		this.save(personalTargetOf(sheet, position), value);
		return true;
	}

	restore(position: CellPosition): boolean {
		const sheet = this.#options.sheet();
		if (!sheet || !shownCellOf(sheet, this.#queued, position).isOverride) return false;
		this.save(personalTargetOf(sheet, position), null);
		return true;
	}

	retry(target: ScoreTarget): void {
		const entry = this.#queued.get(keyOf(target));
		if (entry?.failure) this.save(entry.target, entry.value);
	}

	retryAll(): void {
		for (const { target } of [...this.#queued.values()]) this.retry(target);
	}

	discard(target: ScoreTarget): void {
		this.#drop(keyOf(target));
	}

	async settled(): Promise<boolean> {
		while (this.#sending.size > 0) await Promise.all(this.#sending.values());
		return this.#queued.size === 0;
	}

	async read(request: () => Promise<ScoreSheet | null>): Promise<ScoreSheet | null> {
		const savedMeanwhile: SavedScore[] = [];
		this.#readings.add(savedMeanwhile);
		try {
			const sheet = await request();
			return sheet && savedMeanwhile.reduce((shown, saved) => withSaved(shown, saved), sheet);
		} finally {
			this.#readings.delete(savedMeanwhile);
		}
	}

	#publish() {
		this.#options.onchange(new Map(this.#queued));
	}

	#put(entry: QueuedScore) {
		this.#queued.set(keyOf(entry.target), entry);
		this.#publish();
	}

	#drop(key: string) {
		if (this.#queued.delete(key)) this.#publish();
	}

	#accept(key: string, { target, value }: QueuedScore, effective: number | null) {
		const saved = { target, value, effective };
		for (const reading of this.#readings) reading.push(saved);
		this.#options.onsaved(saved);
		if (this.#queued.get(key)?.value === value) this.#drop(key);
	}

	#reject(key: string, sent: QueuedScore, code: string) {
		if (this.#queued.get(key) !== sent) return;
		if (STALE_TABLE_CODES.has(code)) {
			this.#drop(key);
			this.#options.onrefused({ target: sent.target, value: sent.value, code });
			return;
		}
		const failed = { ...sent, failure: code };
		this.#put(failed);
		this.#options.onfailed(failed);
	}

	async #attempt(key: string, sent: QueuedScore) {
		const settle = await write(this.#options.sectionId, sent).then(
			(effective) => () => this.#accept(key, sent, effective),
			(error: unknown) => () => this.#reject(key, sent, failureCode(error))
		);
		settle();
	}

	async #sendLatest(key: string) {
		let next = this.#queued.get(key);
		while (next && next.failure === null) {
			await this.#attempt(key, next);
			next = this.#queued.get(key);
		}
		this.#sending.delete(key);
	}
}
