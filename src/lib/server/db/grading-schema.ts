import { sql } from 'drizzle-orm';
import {
	check,
	foreignKey,
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex
} from 'drizzle-orm/sqlite-core';
import { assignmentGroups, assignments } from '#lib/server/db/coursework-schema.ts';
import { courses, enrollments, programs, sections, terms, users } from '#lib/server/db/schema.ts';

export const SCORE_CHANGE_CAUSES = [
	'typed',
	'group_score',
	'override_removed',
	'group_changed',
	'zero_fill'
] as const;
export type ScoreChangeCause = (typeof SCORE_CHANGE_CAUSES)[number];

export type StoredLetterGrade = { name: string; minimum: number };

const TIMESTAMP = { mode: 'timestamp_ms' } as const;
const BOOLEAN = { mode: 'boolean' } as const;
const JSON_TEXT = { mode: 'json' } as const;
const CASCADE = { onDelete: 'cascade' } as const;
const RESTRICT = { onDelete: 'restrict' } as const;

export const gradingSchemes = sqliteTable(
	'grading_schemes',
	{
		id: text('id').primaryKey(),
		lecturerId: text('lecturer_id')
			.notNull()
			.references(() => users.id, RESTRICT),
		courseId: text('course_id')
			.notNull()
			.references(() => courses.id, CASCADE),
		programId: text('program_id')
			.notNull()
			.references(() => programs.id, CASCADE),
		termId: text('term_id')
			.notNull()
			.references(() => terms.id, CASCADE),
		revision: integer('revision').notNull(),
		rubricMinimums: text('rubric_minimums', JSON_TEXT).$type<number[]>().notNull(),
		letterGrades: text('letter_grades', JSON_TEXT).$type<StoredLetterGrade[]>().notNull(),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [
		uniqueIndex('grading_schemes_identity_unique').on(
			table.lecturerId,
			table.courseId,
			table.programId,
			table.termId
		),
		index('grading_schemes_course_id_idx').on(table.courseId),
		index('grading_schemes_program_id_idx').on(table.programId),
		index('grading_schemes_term_id_idx').on(table.termId)
	]
);

export const gradingComponents = sqliteTable(
	'grading_components',
	{
		id: text('id').primaryKey(),
		schemeId: text('scheme_id')
			.notNull()
			.references(() => gradingSchemes.id, CASCADE),
		name: text('name').notNull(),
		weight: integer('weight').notNull(),
		position: integer('position').notNull()
	},
	(table) => [
		uniqueIndex('grading_components_id_scheme_unique').on(table.id, table.schemeId),
		index('grading_components_scheme_id_idx').on(table.schemeId),
		check('grading_components_weight_check', sql`${table.weight} between 1 and 10000`)
	]
);

export const assessments = sqliteTable(
	'assessments',
	{
		id: text('id').primaryKey(),
		schemeId: text('scheme_id')
			.notNull()
			.references(() => gradingSchemes.id, CASCADE),
		componentId: text('component_id').notNull(),
		name: text('name').notNull(),
		nameKey: text('name_key').notNull(),
		hasRubric: integer('has_rubric', BOOLEAN).notNull(),
		position: integer('position').notNull(),
		publishedAt: integer('published_at', TIMESTAMP),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [
		foreignKey({
			name: 'assessments_component_fk',
			columns: [table.componentId, table.schemeId],
			foreignColumns: [gradingComponents.id, gradingComponents.schemeId]
		}).onDelete('no action'),
		uniqueIndex('assessments_scheme_name_unique').on(table.schemeId, table.nameKey),
		index('assessments_component_id_idx').on(table.componentId)
	]
);

export const assessmentLinks = sqliteTable(
	'assessment_links',
	{
		assessmentId: text('assessment_id')
			.notNull()
			.references(() => assessments.id, CASCADE),
		sectionId: text('section_id')
			.notNull()
			.references(() => sections.id, RESTRICT),
		assignmentId: text('assignment_id')
			.notNull()
			.unique()
			.references(() => assignments.id, CASCADE)
	},
	(table) => [
		primaryKey({ columns: [table.assessmentId, table.sectionId] }),
		index('assessment_links_section_id_idx').on(table.sectionId)
	]
);

export const scores = sqliteTable(
	'scores',
	{
		assessmentId: text('assessment_id')
			.notNull()
			.references(() => assessments.id, RESTRICT),
		sectionId: text('section_id').notNull(),
		studentId: text('student_id').notNull(),
		value: integer('value').notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [
		primaryKey({ columns: [table.assessmentId, table.sectionId, table.studentId] }),
		foreignKey({
			name: 'scores_enrollment_fk',
			columns: [table.sectionId, table.studentId],
			foreignColumns: [enrollments.sectionId, enrollments.studentId]
		}).onDelete('restrict'),
		index('scores_section_student_idx').on(table.sectionId, table.studentId),
		check('scores_value_check', sql`${table.value} between 0 and 10000`)
	]
);

export const groupScores = sqliteTable(
	'group_scores',
	{
		assessmentId: text('assessment_id')
			.notNull()
			.references(() => assessments.id, RESTRICT),
		sectionId: text('section_id')
			.notNull()
			.references(() => sections.id, RESTRICT),
		groupId: text('group_id')
			.notNull()
			.references(() => assignmentGroups.id, RESTRICT),
		value: integer('value').notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [
		primaryKey({ columns: [table.assessmentId, table.groupId] }),
		index('group_scores_section_id_idx').on(table.sectionId),
		index('group_scores_group_id_idx').on(table.groupId),
		check('group_scores_value_check', sql`${table.value} between 0 and 10000`)
	]
);

export const scoreChanges = sqliteTable(
	'score_changes',
	{
		id: text('id').primaryKey(),
		assessmentId: text('assessment_id')
			.notNull()
			.references(() => assessments.id, RESTRICT),
		sectionId: text('section_id').notNull(),
		studentId: text('student_id').notNull(),
		cause: text('cause', { enum: SCORE_CHANGE_CAUSES }).notNull(),
		oldValue: integer('old_value'),
		newValue: integer('new_value'),
		changedBy: text('changed_by')
			.notNull()
			.references(() => users.id, RESTRICT),
		changedAt: integer('changed_at', TIMESTAMP).notNull()
	},
	(table) => [
		foreignKey({
			name: 'score_changes_enrollment_fk',
			columns: [table.sectionId, table.studentId],
			foreignColumns: [enrollments.sectionId, enrollments.studentId]
		}).onDelete('restrict'),
		index('score_changes_section_student_changed_at_idx').on(
			table.sectionId,
			table.studentId,
			table.changedAt
		),
		index('score_changes_assessment_id_idx').on(table.assessmentId),
		check(
			'score_changes_cause_check',
			sql`${table.cause} in ('typed', 'group_score', 'override_removed', 'group_changed', 'zero_fill')`
		)
	]
);
