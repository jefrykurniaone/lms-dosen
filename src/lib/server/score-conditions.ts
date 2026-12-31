import { and, eq, exists, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { AssignmentTarget } from '#lib/server/assignment-groups.ts';
import { getDb } from '#lib/server/db/client.ts';
import { assignments } from '#lib/server/db/coursework-schema.ts';
import { assessmentLinks, groupScores, scores } from '#lib/server/db/grading-schema.ts';

export type AnswerOwner = { studentId: string | SQLWrapper } | { groupId: string | SQLWrapper };

const FOUND = { found: sql`1` };

export function isScoredIn(assessmentId: string | SQLWrapper, sectionId: string | SQLWrapper): SQL {
	const own = getDb()
		.select(FOUND)
		.from(scores)
		.where(and(eq(scores.assessmentId, assessmentId), eq(scores.sectionId, sectionId)));
	const ofGroups = getDb()
		.select(FOUND)
		.from(groupScores)
		.where(and(eq(groupScores.assessmentId, assessmentId), eq(groupScores.sectionId, sectionId)));
	return sql`(${exists(own)} or ${exists(ofGroups)})`;
}

function isLinkOf({ sectionId, assignmentId }: AssignmentTarget): SQL | undefined {
	return and(
		eq(assessmentLinks.assignmentId, assignmentId),
		eq(assessmentLinks.sectionId, sectionId)
	);
}

export function isAssignmentScored(target: AssignmentTarget): SQL {
	const isScored = isScoredIn(assessmentLinks.assessmentId, assessmentLinks.sectionId);
	return exists(
		getDb()
			.select(FOUND)
			.from(assessmentLinks)
			.where(and(isLinkOf(target), isScored))
	);
}

function hasOwnScore(target: AssignmentTarget, studentId: string | SQLWrapper): SQL {
	const isOfLink = and(
		eq(scores.assessmentId, assessmentLinks.assessmentId),
		eq(scores.sectionId, assessmentLinks.sectionId),
		eq(scores.studentId, studentId)
	);
	const isIndividual = and(
		eq(assignments.id, assessmentLinks.assignmentId),
		eq(assignments.kind, 'individual')
	);
	return exists(
		getDb()
			.select(FOUND)
			.from(assessmentLinks)
			.innerJoin(assignments, isIndividual)
			.innerJoin(scores, isOfLink)
			.where(isLinkOf(target))
	);
}

function hasGroupScore(target: AssignmentTarget, groupId: string | SQLWrapper): SQL {
	const isOfLink = and(
		eq(groupScores.assessmentId, assessmentLinks.assessmentId),
		eq(groupScores.sectionId, assessmentLinks.sectionId),
		eq(groupScores.groupId, groupId)
	);
	return exists(
		getDb()
			.select(FOUND)
			.from(assessmentLinks)
			.innerJoin(groupScores, isOfLink)
			.where(isLinkOf(target))
	);
}

export function isAnswerGraded(target: AssignmentTarget, owner: AnswerOwner): SQL {
	return 'groupId' in owner
		? hasGroupScore(target, owner.groupId)
		: hasOwnScore(target, owner.studentId);
}
