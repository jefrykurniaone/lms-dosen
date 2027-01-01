import { inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import { summarize, type ScoreSummary } from '#lib/scoring/final-score.ts';
import { letterOf, rubricIndexOf } from '#lib/scoring/grades.ts';
import type { SectionAccess } from '#lib/server/access.ts';
import { apiErrorForStatus, HTTP_STATUS } from '#lib/server/api-error.ts';
import { getDb } from '#lib/server/db/client.ts';
import { compileQuery } from '#lib/server/db/compiled-query.ts';
import {
	assessments,
	gradingComponents,
	gradingSchemes,
	type StoredLetterGrade
} from '#lib/server/db/grading-schema.ts';
import { schemeIdOf } from '#lib/server/grading-schemes.ts';
import { effectiveScoreOf } from '#lib/server/section-scores.ts';

export type OwnAssessment = {
	name: string;
	isPublished: boolean;
	value: number | null;
	rubricIndex: number | null;
};

export type OwnComponent = {
	name: string;
	weight: number;
	score: number | null;
	assessments: OwnAssessment[];
};

export type OwnScores = {
	components: OwnComponent[];
	finalScore: number | null;
	letterGrade: string | null;
	collected: ScoreSummary['collected'];
};

type ComponentRow = { id: string; name: string; weight: number; position: number };
type AssessmentRow = {
	componentId: string;
	name: string;
	position: number;
	hasRubric: number;
	isPublished: number;
	value: number | null;
};
type SchemeRow = {
	rubricMinimums: number[];
	letterGrades: StoredLetterGrade[];
	components: ComponentRow[];
	assessments: AssessmentRow[];
};

const SECTION_ID = sql.placeholder('sectionId');
const STUDENT_ID = sql.placeholder('studentId');

function rowsOf<Row>(columns: SQL, source: SQL): SQL<Row[]> {
	const rows = sql<string>`(select json_group_array(json_object(${columns})) from ${source})`;
	return rows.mapWith((json: string) => JSON.parse(json) as Row[]);
}

function componentsOfScheme(): SQL<ComponentRow[]> {
	const { id, name, weight, position, schemeId } = gradingComponents;
	return rowsOf(
		sql`'id', ${id}, 'name', ${name}, 'weight', ${weight}, 'position', ${position}`,
		sql`${gradingComponents} where ${schemeId} = ${gradingSchemes.id}`
	);
}

function assessmentsOfScheme(): SQL<AssessmentRow[]> {
	const { id, componentId, name, position, hasRubric, publishedAt, schemeId } = assessments;
	const isPublished = isNotNull(publishedAt);
	const score = effectiveScoreOf({
		assessmentId: id,
		sectionId: SECTION_ID,
		studentId: STUDENT_ID
	});
	const publishedScore = sql`case when ${isPublished} then ${score} end`;
	return rowsOf(
		sql`'componentId', ${componentId}, 'name', ${name}, 'position', ${position}, 'hasRubric', ${hasRubric}, 'isPublished', ${isPublished}, 'value', ${publishedScore}`,
		sql`${assessments} where ${schemeId} = ${gradingSchemes.id}`
	);
}

const publishedScoresOfStudent = compileQuery(() =>
	getDb()
		.select({
			rubricMinimums: gradingSchemes.rubricMinimums,
			letterGrades: gradingSchemes.letterGrades,
			components: componentsOfScheme(),
			assessments: assessmentsOfScheme()
		})
		.from(gradingSchemes)
		.where(inArray(gradingSchemes.id, schemeIdOf(SECTION_ID)))
);

function byPosition(one: { position: number }, other: { position: number }): number {
	return one.position - other.position;
}

function assessmentView(row: AssessmentRow, rubricMinimums: readonly number[]): OwnAssessment {
	const { name, value } = row;
	const isGraded = row.hasRubric === 1 && value !== null;
	return {
		name,
		isPublished: row.isPublished === 1,
		value,
		rubricIndex: isGraded ? rubricIndexOf(value, rubricMinimums) : null
	};
}

function scoresView(scheme: SchemeRow): OwnScores {
	const ordered = scheme.assessments.toSorted(byPosition);
	const components = scheme.components.toSorted(byPosition).map(({ id, name, weight }) => ({
		name,
		weight,
		rows: ordered.filter(({ componentId }) => componentId === id)
	}));
	const { componentScores, finalScore, collected } = summarize(
		components.map(({ weight, rows }) => ({ weight, values: rows.map(({ value }) => value) }))
	);
	return {
		components: components.map(({ name, weight, rows }, index) => ({
			name,
			weight,
			score: componentScores[index] ?? null,
			assessments: rows.map((row) => assessmentView(row, scheme.rubricMinimums))
		})),
		finalScore,
		letterGrade: finalScore === null ? null : letterOf(finalScore, scheme.letterGrades),
		collected
	};
}

export async function readOwnScores({ user, section }: SectionAccess): Promise<OwnScores | null> {
	if (user.role !== 'student') throw apiErrorForStatus(HTTP_STATUS.FORBIDDEN);
	const values = { sectionId: section.id, studentId: user.id };
	const [scheme] = await publishedScoresOfStudent.execute(values);
	return scheme ? scoresView(scheme) : null;
}
