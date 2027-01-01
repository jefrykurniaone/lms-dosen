import { and, eq, exists, isNull, sql, type SQL } from 'drizzle-orm';
import { ApiError, HTTP_STATUS, validationFailed } from '#lib/server/api-error.ts';
import { assessmentNotFound } from '#lib/server/assessment-links.ts';
import { getDb } from '#lib/server/db/client.ts';
import { assessments, groupScores, scoreChanges, scores } from '#lib/server/db/grading-schema.ts';
import { isAssessmentOf } from '#lib/server/grading-schemes.ts';

export type RemovedAssessment = { sectionId: string; assessmentId: string };

const COUNT_FIELD = 'scoreCount';
const COUNT_TEXT = /^\d{1,9}$/;
const CLAIMED_AT = new Date(-1);
const FOUND = { found: sql`1` };

export function readScoreCount(query: URLSearchParams): number {
	const sent = query.get(COUNT_FIELD);
	if (sent !== null && COUNT_TEXT.test(sent)) return Number(sent);
	const code = sent === null ? 'required' : 'invalid';
	throw validationFailed([{ field: COUNT_FIELD, code }]);
}

function isTarget({ sectionId, assessmentId }: RemovedAssessment): SQL | undefined {
	return and(eq(assessments.id, assessmentId), isAssessmentOf(assessmentId, sectionId));
}

function hasScoreCount({ assessmentId }: RemovedAssessment, seenCount: number): SQL {
	const own = sql`(select count(*) from ${scores} where ${eq(scores.assessmentId, assessmentId)})`;
	const ofGroups = sql`(select count(*) from ${groupScores} where ${eq(groupScores.assessmentId, assessmentId)})`;
	return sql`${own} + ${ofGroups} = ${seenCount}`;
}

function claim(target: RemovedAssessment, seenCount: number) {
	const isDraft = isNull(assessments.publishedAt);
	return getDb()
		.update(assessments)
		.set({ updatedAt: CLAIMED_AT })
		.where(and(isTarget(target), isDraft, hasScoreCount(target, seenCount)));
}

function isClaimed({ assessmentId }: RemovedAssessment): SQL {
	const claimed = and(eq(assessments.id, assessmentId), eq(assessments.updatedAt, CLAIMED_AT));
	return exists(getDb().select(FOUND).from(assessments).where(claimed));
}

function conflict(code: string, message: string): ApiError {
	return new ApiError({ status: HTTP_STATUS.CONFLICT, code, message });
}

async function refusalOf(target: RemovedAssessment): Promise<ApiError> {
	const [kept] = await getDb()
		.select({ publishedAt: assessments.publishedAt })
		.from(assessments)
		.where(isTarget(target));
	if (!kept) return assessmentNotFound();
	if (kept.publishedAt) {
		return conflict('assessment_published', 'A published assessment cannot be deleted');
	}
	return conflict('scores_changed', 'The assessment no longer has the number of scores sent');
}

export async function deleteAssessment(
	target: RemovedAssessment,
	seenCount: number
): Promise<void> {
	const db = getDb();
	const { assessmentId } = target;
	const isDeletable = isClaimed(target);
	const [, , , , deleted] = await db.batch([
		claim(target, seenCount),
		db.delete(scores).where(and(eq(scores.assessmentId, assessmentId), isDeletable)),
		db.delete(groupScores).where(and(eq(groupScores.assessmentId, assessmentId), isDeletable)),
		db.delete(scoreChanges).where(and(eq(scoreChanges.assessmentId, assessmentId), isDeletable)),
		db
			.delete(assessments)
			.where(and(eq(assessments.id, assessmentId), isDeletable))
			.returning({ id: assessments.id })
	]);
	if (deleted.length === 0) throw await refusalOf(target);
}
