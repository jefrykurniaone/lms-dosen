import { env } from 'cloudflare:workers';
import { and, eq, exists, sql, type SQL } from 'drizzle-orm';
import { HIGHEST_SCORE } from '#lib/scoring/scheme-rules.ts';
import {
	ApiError,
	HTTP_STATUS,
	validationFailed,
	type ApiErrorField
} from '#lib/server/api-error.ts';
import { getDb } from '#lib/server/db/client.ts';
import { compileQuery } from '#lib/server/db/compiled-query.ts';
import { scores, type ScoreChangeCause } from '#lib/server/db/grading-schema.ts';
import { enrollments, sections } from '#lib/server/db/schema.ts';
import { isAssessmentOf } from '#lib/server/grading-schemes.ts';
import { recordChanges } from '#lib/server/score-changes.ts';
import {
	assessmentNotFound,
	effectiveScoreOf,
	groupIdOf,
	ownScoreOf,
	scoreOfGroup,
	studentNotFound
} from '#lib/server/section-scores.ts';

export type StudentCell = { sectionId: string; assessmentId: string; studentId: string };

export type ScoreInput = { value: number | null; groupId: string | null };

export type ScoreView = { value: number | null; effective: number | null };

type CellState = ScoreView & { isAssessment: number; isEnrolled: number; groupId: string | null };

const CELL = {
	sectionId: sql.placeholder('sectionId'),
	assessmentId: sql.placeholder('assessmentId'),
	studentId: sql.placeholder('studentId')
};
const SEEN_GROUP_ID = sql.placeholder('groupId');
const VALUE = sql.placeholder('value');
const NOW = sql.placeholder('now');
const ORIGIN = {
	cause: sql.placeholder('cause'),
	changedBy: sql.placeholder('changedBy'),
	changedAt: NOW
};

function valueCode(value: unknown): string | null {
	if (value === null) return null;
	if (value === undefined) return 'required';
	if (!Number.isInteger(value)) return 'invalid';
	return Number(value) < 0 || Number(value) > HIGHEST_SCORE ? 'out_of_range' : null;
}

function groupCode(groupId: unknown): string | null {
	if (groupId === undefined) return 'required';
	return groupId === null || (typeof groupId === 'string' && groupId !== '') ? null : 'invalid';
}

function assertValid(codes: Record<string, string | null>): void {
	const fields = Object.entries(codes).flatMap(([field, code]): ApiErrorField[] =>
		code === null ? [] : [{ field, code }]
	);
	if (fields.length > 0) throw validationFailed(fields);
}

export function readScoreValue(body: unknown): number | null {
	const { value } = (body ?? {}) as Record<string, unknown>;
	assertValid({ value: valueCode(value) });
	return value as number | null;
}

export function readScoreInput(body: unknown): ScoreInput {
	const { value, groupId } = (body ?? {}) as Record<string, unknown>;
	assertValid({ value: valueCode(value), groupId: groupCode(groupId) });
	return { value, groupId } as ScoreInput;
}

function isActiveInSection(): SQL {
	const isActive = and(
		eq(enrollments.sectionId, CELL.sectionId),
		eq(enrollments.studentId, CELL.studentId),
		eq(enrollments.status, 'active')
	);
	return exists(getDb().select({ id: enrollments.id }).from(enrollments).where(isActive));
}

function isWritable(): SQL | undefined {
	return and(
		isAssessmentOf(CELL.assessmentId, CELL.sectionId),
		isActiveInSection(),
		sql`${groupIdOf(CELL)} is ${SEEN_GROUP_ID}`
	);
}

const changeOfCell = compileQuery(() => {
	const inherited = scoreOfGroup(CELL.assessmentId, groupIdOf(CELL));
	return recordChanges(
		CELL,
		ORIGIN,
		sql`select ${CELL.studentId} as student_id, ${effectiveScoreOf(CELL)} as old_value, coalesce(${VALUE}, ${inherited}) as new_value where ${isWritable()}`
	);
});

const storeScore = compileQuery(() =>
	getDb()
		.insert(scores)
		.select(
			sql`select ${CELL.assessmentId}, ${CELL.sectionId}, ${CELL.studentId}, ${VALUE}, ${NOW} where ${isWritable()}`
		)
		.onConflictDoUpdate({
			target: [scores.assessmentId, scores.sectionId, scores.studentId],
			set: { value: sql`excluded.value`, updatedAt: sql`excluded.updated_at` }
		})
);

const clearScore = compileQuery(() =>
	getDb()
		.delete(scores)
		.where(
			and(
				eq(scores.assessmentId, CELL.assessmentId),
				eq(scores.sectionId, CELL.sectionId),
				eq(scores.studentId, CELL.studentId),
				isWritable()
			)
		)
);

const stateOfCell = compileQuery(() =>
	getDb()
		.select({
			isAssessment: isAssessmentOf(CELL.assessmentId, CELL.sectionId).as('isAssessment'),
			isEnrolled: isActiveInSection().as('isEnrolled'),
			groupId: groupIdOf(CELL).as('groupId'),
			value: ownScoreOf(CELL).as('value'),
			effective: effectiveScoreOf(CELL).as('effective')
		})
		.from(sections)
		.where(eq(sections.id, CELL.sectionId))
);

function assertWritten(
	state: CellState | undefined,
	{ groupId }: ScoreInput
): asserts state is CellState {
	if (!state?.isAssessment) throw assessmentNotFound();
	if (!state.isEnrolled) throw studentNotFound();
	if (state.groupId === groupId) return;
	throw new ApiError({
		status: HTTP_STATUS.CONFLICT,
		code: 'group_changed',
		message: 'The student is not in the group the sender has seen'
	});
}

function causeOf({ value, groupId }: ScoreInput): ScoreChangeCause {
	return value === null && groupId !== null ? 'override_removed' : 'typed';
}

export async function saveScore(
	cell: StudentCell,
	input: ScoreInput,
	changedBy: string
): Promise<ScoreView> {
	const values = { ...cell, ...input, changedBy, cause: causeOf(input), now: Date.now() };
	const write = input.value === null ? clearScore : storeScore;
	const answers = await env.DB.batch<CellState>([
		changeOfCell.bind(values),
		write.bind(values),
		stateOfCell.bind(values)
	]);
	const state = answers.at(-1)?.results[0];
	assertWritten(state, input);
	return { value: state.value, effective: state.effective };
}
