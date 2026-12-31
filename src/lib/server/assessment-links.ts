import { and, eq, exists, ne, not, notExists, or, sql, type SQL } from 'drizzle-orm';
import { ApiError, HTTP_STATUS, validationFailed } from '#lib/server/api-error.ts';
import { isGroupedAssignment, type AssignmentTarget } from '#lib/server/assignment-groups.ts';
import { findAssignment } from '#lib/server/assignments.ts';
import { assignments } from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { assessmentLinks, assessments } from '#lib/server/db/grading-schema.ts';
import { isAssessmentOf } from '#lib/server/grading-schemes.ts';
import { isAssignmentScored, isScoredIn } from '#lib/server/score-conditions.ts';

export type AssessmentLink = { assignmentId: string; assessmentId: string };

const FOUND = { found: sql`1` };
const ASSESSMENT_FIELD = 'assessmentId';

export function assessmentNotFound(): ApiError {
	return new ApiError({
		status: HTTP_STATUS.NOT_FOUND,
		code: 'assessment_not_found',
		message: 'The grading scheme of this section has no such assessment'
	});
}

export function assessmentLinked(): ApiError {
	return new ApiError({
		status: HTTP_STATUS.CONFLICT,
		code: 'assessment_linked',
		message: 'The assignment or the assessment is already linked in this section'
	});
}

function assessmentScored(): ApiError {
	return new ApiError({
		status: HTTP_STATUS.CONFLICT,
		code: 'assessment_scored',
		message: 'The link of a group assignment cannot change once the assessment has scores'
	});
}

export function readAssessmentId(body: unknown): string {
	const { assessmentId } = (body ?? {}) as Record<string, unknown>;
	if (typeof assessmentId === 'string' && assessmentId !== '') return assessmentId;
	const code = assessmentId === undefined ? 'required' : 'invalid';
	throw validationFailed([{ field: ASSESSMENT_FIELD, code }]);
}

function linksWhere(condition: SQL | undefined) {
	return getDb().select(FOUND).from(assessmentLinks).where(condition);
}

function isLinkOf({ sectionId, assignmentId }: AssignmentTarget): SQL | undefined {
	return and(
		eq(assessmentLinks.assignmentId, assignmentId),
		eq(assessmentLinks.sectionId, sectionId)
	);
}

function isHeldByAnother(
	{ sectionId, assignmentId }: AssignmentTarget,
	assessmentId: string
): SQL | undefined {
	return and(
		eq(assessmentLinks.assessmentId, assessmentId),
		eq(assessmentLinks.sectionId, sectionId),
		ne(assessmentLinks.assignmentId, assignmentId)
	);
}

function isAssignmentOfSection({ sectionId, assignmentId }: AssignmentTarget): SQL | undefined {
	return and(eq(assignments.id, assignmentId), eq(assignments.sectionId, sectionId));
}

export function isUnlinkedAssignment(target: AssignmentTarget): SQL {
	const links = linksWhere(eq(assessmentLinks.assignmentId, target.assignmentId));
	return exists(
		getDb()
			.select(FOUND)
			.from(assignments)
			.where(and(isAssignmentOfSection(target), notExists(links)))
	);
}

export function insertNewLink({ sectionId, assignmentId }: AssignmentTarget, assessmentId: string) {
	const created = getDb().select(FOUND).from(assessments).where(eq(assessments.id, assessmentId));
	return getDb()
		.insert(assessmentLinks)
		.select(sql`select ${assessmentId}, ${sectionId}, ${assignmentId} where ${exists(created)}`);
}

function isRelinkable(target: AssignmentTarget, assessmentId: string): SQL | undefined {
	const isSame = and(isLinkOf(target), eq(assessmentLinks.assessmentId, assessmentId));
	const isScored = or(isScoredIn(assessmentId, target.sectionId), isAssignmentScored(target));
	return or(exists(linksWhere(isSame)), not(and(isGroupedAssignment(target), isScored)!));
}

function upsertLink(target: AssignmentTarget, assessmentId: string) {
	const { sectionId } = target;
	const condition = and(
		isAssignmentOfSection(target),
		isAssessmentOf(assessmentId, sectionId),
		notExists(linksWhere(isHeldByAnother(target, assessmentId))),
		isRelinkable(target, assessmentId)
	);
	return getDb()
		.insert(assessmentLinks)
		.select(
			sql`select ${assessmentId}, ${sectionId}, ${assignments.id} from ${assignments} where ${condition}`
		)
		.onConflictDoUpdate({
			target: assessmentLinks.assignmentId,
			set: { assessmentId: sql`excluded.assessment_id` }
		})
		.returning({ assignmentId: assessmentLinks.assignmentId });
}

async function linkRefusalOf(target: AssignmentTarget, assessmentId: string): Promise<ApiError> {
	await findAssignment(target.sectionId, target.assignmentId);
	const known = await getDb()
		.select(FOUND)
		.from(assessments)
		.where(and(eq(assessments.id, assessmentId), isAssessmentOf(assessmentId, target.sectionId)));
	if (known.length === 0) return assessmentNotFound();
	const taken = await linksWhere(isHeldByAnother(target, assessmentId));
	return taken.length > 0 ? assessmentLinked() : assessmentScored();
}

export async function linkAssessment(
	target: AssignmentTarget,
	assessmentId: string
): Promise<AssessmentLink> {
	const [written] = await getDb().batch([upsertLink(target, assessmentId)]);
	if (written.length === 0) throw await linkRefusalOf(target, assessmentId);
	return { assignmentId: target.assignmentId, assessmentId };
}

export async function unlinkAssessment(target: AssignmentTarget): Promise<void> {
	const db = getDb();
	const isScored = isScoredIn(assessmentLinks.assessmentId, assessmentLinks.sectionId);
	const isLocked = and(isGroupedAssignment(target), isScored)!;
	const [removed] = await db.batch([
		db
			.delete(assessmentLinks)
			.where(and(isLinkOf(target), not(isLocked)))
			.returning({ assignmentId: assessmentLinks.assignmentId })
	]);
	if (removed.length > 0) return;
	await findAssignment(target.sectionId, target.assignmentId);
	const kept = await linksWhere(isLinkOf(target));
	if (kept.length > 0) throw assessmentScored();
}
