import {
	and,
	eq,
	sql,
	type Column,
	type Placeholder,
	type SQL,
	type SQLWrapper
} from 'drizzle-orm';
import { sectionNotFound } from '#lib/server/access.ts';
import { ApiError, HTTP_STATUS } from '#lib/server/api-error.ts';
import { GROUP_KIND } from '#lib/server/assignment-groups.ts';
import {
	assignmentGroupMembers,
	assignmentGroups,
	assignments
} from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { compileQuery } from '#lib/server/db/compiled-query.ts';
import { assessmentLinks, groupScores, scores } from '#lib/server/db/grading-schema.ts';
import { enrollments, sections, users, type EnrollmentStatus } from '#lib/server/db/schema.ts';
import { readScheme, type SchemeView } from '#lib/server/grading-schemes.ts';

export type ScoreTarget = {
	assessmentId: string | SQLWrapper;
	sectionId: string | Placeholder;
};

export type ScoreCell = ScoreTarget & { studentId: string | SQLWrapper };

export type ScoredStudent = {
	id: string;
	studentNumber: string;
	name: string;
	status: EnrollmentStatus;
};

export type ScoredGroup = {
	id: string;
	assessmentId: string;
	name: string;
	studentIds: string[];
};

export type ScoreMap = Record<string, Record<string, number>>;

export type SectionScores = SchemeView & {
	students: ScoredStudent[];
	groups: ScoredGroup[];
	scores: ScoreMap;
	groupScores: ScoreMap;
};

const SECTION_ID = sql.placeholder('sectionId');
const GROUP_ORDER = new Intl.Collator('id', { numeric: true });

function notFound(code: string, message: string): ApiError {
	return new ApiError({ status: HTTP_STATUS.NOT_FOUND, code, message });
}

export function assessmentNotFound(): ApiError {
	return notFound(
		'assessment_not_found',
		'The grading scheme of this section has no such assessment'
	);
}

export function studentNotFound(): ApiError {
	return notFound('student_not_found', 'This section has no such student');
}

function isGroupedLink(): SQL | undefined {
	return and(eq(assignments.id, assessmentLinks.assignmentId), eq(assignments.kind, GROUP_KIND));
}

function isLinkOf({ assessmentId, sectionId }: ScoreTarget): SQL | undefined {
	return and(
		eq(assessmentLinks.assessmentId, assessmentId),
		eq(assessmentLinks.sectionId, sectionId)
	);
}

export function groupsOf(target: ScoreTarget, condition?: SQL) {
	return getDb()
		.select({ id: assignmentGroups.id })
		.from(assessmentLinks)
		.innerJoin(assignments, isGroupedLink())
		.innerJoin(assignmentGroups, eq(assignmentGroups.assignmentId, assignments.id))
		.where(and(isLinkOf(target), condition));
}

export function groupIdOf(cell: ScoreCell): SQL<string | null> {
	const membership = getDb()
		.select({ groupId: assignmentGroupMembers.groupId })
		.from(assessmentLinks)
		.innerJoin(assignments, isGroupedLink())
		.innerJoin(assignmentGroupMembers, eq(assignmentGroupMembers.assignmentId, assignments.id))
		.where(and(isLinkOf(cell), eq(assignmentGroupMembers.studentId, cell.studentId)));
	return sql`${membership}`;
}

export function ownScoreOf({ assessmentId, sectionId, studentId }: ScoreCell): SQL<number | null> {
	const isOwn = and(
		eq(scores.assessmentId, assessmentId),
		eq(scores.sectionId, sectionId),
		eq(scores.studentId, studentId)
	);
	return sql`${getDb().select({ value: scores.value }).from(scores).where(isOwn)}`;
}

export function scoreOfGroup(
	assessmentId: string | SQLWrapper,
	groupId: string | SQLWrapper
): SQL<number | null> {
	const isOfGroup = and(
		eq(groupScores.assessmentId, assessmentId),
		eq(groupScores.groupId, groupId)
	);
	return sql`${getDb().select({ value: groupScores.value }).from(groupScores).where(isOfGroup)}`;
}

export function effectiveScoreOf(cell: ScoreCell): SQL<number | null> {
	return sql`coalesce(${ownScoreOf(cell)}, ${scoreOfGroup(cell.assessmentId, groupIdOf(cell))})`;
}

function parsed<Value>(json: SQL): SQL<Value> {
	return sql<string>`(select ${json})`.mapWith((text: string) => JSON.parse(text) as Value);
}

function studentsOfSection(): SQL<ScoredStudent[]> {
	const { id, username, name } = users;
	const row = sql`'id', ${id}, 'studentNumber', ${username}, 'name', ${name}, 'status', ${enrollments.status}`;
	return parsed(
		sql`json_group_array(json_object(${row})) from ${enrollments} inner join ${users} on ${eq(id, enrollments.studentId)} where ${eq(enrollments.sectionId, SECTION_ID)}`
	);
}

function groupsOfSection(): SQL<ScoredGroup[]> {
	const { id, name, assignmentId } = assignmentGroups;
	const members = sql`(select json_group_array(${assignmentGroupMembers.studentId}) from ${assignmentGroupMembers} where ${eq(assignmentGroupMembers.groupId, id)})`;
	const row = sql`'id', ${id}, 'assessmentId', ${assessmentLinks.assessmentId}, 'name', ${name}, 'studentIds', json(${members})`;
	return parsed(
		sql`json_group_array(json_object(${row})) from ${assessmentLinks} inner join ${assignments} on ${isGroupedLink()} inner join ${assignmentGroups} on ${eq(assignmentId, assignments.id)} where ${eq(assessmentLinks.sectionId, SECTION_ID)}`
	);
}

function scoresPerAssessment(
	table: typeof scores | typeof groupScores,
	ownerId: Column
): SQL<ScoreMap> {
	const perAssessment = sql`select ${table.assessmentId} as assessment_id, json_group_object(${ownerId}, ${table.value}) as owners from ${table} where ${eq(table.sectionId, SECTION_ID)} group by ${table.assessmentId}`;
	return parsed(
		sql`json_group_object(scored.assessment_id, json(scored.owners)) from (${perAssessment}) as scored`
	);
}

const sheetOfSection = compileQuery(() =>
	getDb()
		.select({
			students: studentsOfSection(),
			groups: groupsOfSection(),
			scores: scoresPerAssessment(scores, scores.studentId),
			groupScores: scoresPerAssessment(groupScores, groupScores.groupId)
		})
		.from(sections)
		.where(eq(sections.id, SECTION_ID))
);

export async function readSectionScores({ id }: { id: string }): Promise<SectionScores> {
	const view = await readScheme({ id });
	const [sheet] = await sheetOfSection.execute({ sectionId: id });
	if (!sheet) throw sectionNotFound();
	return {
		...view,
		students: sheet.students.sort((one, other) =>
			one.studentNumber < other.studentNumber ? -1 : 1
		),
		groups: sheet.groups
			.map((group) => ({
				...group,
				studentIds: group.studentIds.toSorted((one, other) => (one < other ? -1 : 1))
			}))
			.sort((one, other) => GROUP_ORDER.compare(one.name, other.name)),
		scores: sheet.scores,
		groupScores: sheet.groupScores
	};
}
