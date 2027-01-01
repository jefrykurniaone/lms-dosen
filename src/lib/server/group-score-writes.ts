import { and, eq, sql, type SQL } from 'drizzle-orm';
import { groupNotFound } from '#lib/server/assignment-groups.ts';
import { assignmentGroupMembers } from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { groupScores } from '#lib/server/db/grading-schema.ts';
import { sections } from '#lib/server/db/schema.ts';
import { isAssessmentOf } from '#lib/server/grading-schemes.ts';
import { recordChanges } from '#lib/server/score-changes.ts';
import {
	assessmentNotFound,
	groupsOf,
	ownScoreOf,
	scoreOfGroup
} from '#lib/server/section-scores.ts';

export type GroupCell = { sectionId: string; assessmentId: string; groupId: string };

export type GroupScoreView = { value: number | null };

type GroupScoreWrite = GroupCell & { value: number | null; changedBy: string; changedAt: number };

function isGroupOfAssessment(cell: GroupCell): SQL {
	return sql`${cell.groupId} in ${groupsOf(cell)}`;
}

function isWritable(cell: GroupCell): SQL | undefined {
	return and(isAssessmentOf(cell.assessmentId, cell.sectionId), isGroupOfAssessment(cell));
}

function changesOfMembers(write: GroupScoreWrite) {
	const { assessmentId, groupId, value } = write;
	const { studentId } = assignmentGroupMembers;
	const condition = and(
		eq(assignmentGroupMembers.groupId, groupId),
		sql`${ownScoreOf({ ...write, studentId })} is null`,
		isWritable(write)
	);
	return recordChanges(
		write,
		{ ...write, cause: 'group_score' },
		sql`select ${studentId} as student_id, ${scoreOfGroup(assessmentId, groupId)} as old_value, ${value} as new_value from ${assignmentGroupMembers} where ${condition}`
	);
}

function storeGroupScore(write: GroupScoreWrite) {
	const { assessmentId, sectionId, groupId, value, changedAt } = write;
	return getDb()
		.insert(groupScores)
		.select(
			sql`select ${assessmentId}, ${sectionId}, ${groupId}, ${value}, ${changedAt} where ${isWritable(write)}`
		)
		.onConflictDoUpdate({
			target: [groupScores.assessmentId, groupScores.groupId],
			set: { value: sql`excluded.value`, updatedAt: sql`excluded.updated_at` }
		});
}

function clearGroupScore(write: GroupScoreWrite) {
	return getDb()
		.delete(groupScores)
		.where(
			and(
				eq(groupScores.assessmentId, write.assessmentId),
				eq(groupScores.groupId, write.groupId),
				isWritable(write)
			)
		);
}

function stateOf(cell: GroupCell) {
	return getDb()
		.select({
			isAssessment: isAssessmentOf(cell.assessmentId, cell.sectionId)
				.mapWith(Boolean)
				.as('is_assessment'),
			isGroup: isGroupOfAssessment(cell).mapWith(Boolean).as('is_group'),
			value: scoreOfGroup(cell.assessmentId, cell.groupId).as('value')
		})
		.from(sections)
		.where(eq(sections.id, cell.sectionId));
}

export async function saveGroupScore(
	cell: GroupCell,
	value: number | null,
	changedBy: string
): Promise<GroupScoreView> {
	const write = { ...cell, value, changedBy, changedAt: Date.now() };
	const [, , [state]] = await getDb().batch([
		changesOfMembers(write),
		value === null ? clearGroupScore(write) : storeGroupScore(write),
		stateOf(cell)
	]);
	if (!state?.isAssessment) throw assessmentNotFound();
	if (!state.isGroup) throw groupNotFound();
	return { value: state.value };
}
