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
import { FILE_FORMATS } from '#lib/file-rules.ts';
import { sections, users } from '#lib/server/db/schema.ts';

export const FILE_STATES = ['reserved', 'stored', 'attached', 'deleting'] as const;
export type FileState = (typeof FILE_STATES)[number];

export const ASSIGNMENT_KINDS = ['individual', 'group'] as const;
export type AssignmentKind = (typeof ASSIGNMENT_KINDS)[number];

const TIMESTAMP = { mode: 'timestamp_ms' } as const;
const CASCADE = { onDelete: 'cascade' } as const;
const RESTRICT = { onDelete: 'restrict' } as const;

export const files = sqliteTable(
	'files',
	{
		id: text('id').primaryKey(),
		name: text('name').notNull(),
		format: text('format', { enum: FILE_FORMATS }).notNull(),
		sizeBytes: integer('size_bytes').notNull(),
		state: text('state', { enum: FILE_STATES }).notNull(),
		uploadedBy: text('uploaded_by')
			.notNull()
			.references(() => users.id, RESTRICT),
		createdAt: integer('created_at', TIMESTAMP).notNull()
	},
	(table) => [
		index('files_state_created_at_idx').on(table.state, table.createdAt),
		check('files_format_check', sql`${table.format} in ('pdf', 'ppt', 'pptx', 'doc', 'docx')`),
		check('files_size_check', sql`${table.sizeBytes} > 0`),
		check(
			'files_state_check',
			sql`${table.state} in ('reserved', 'stored', 'attached', 'deleting')`
		)
	]
);

export const fileUploadCounts = sqliteTable(
	'file_upload_counts',
	{
		userId: text('user_id')
			.notNull()
			.references(() => users.id, CASCADE),
		day: text('day').notNull(),
		uploads: integer('uploads').notNull()
	},
	(table) => [primaryKey({ columns: [table.userId, table.day] })]
);

export const materials = sqliteTable(
	'materials',
	{
		id: text('id').primaryKey(),
		sectionId: text('section_id')
			.notNull()
			.references(() => sections.id, RESTRICT),
		title: text('title').notNull(),
		position: integer('position').notNull(),
		fileId: text('file_id')
			.notNull()
			.references(() => files.id, RESTRICT),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [
		index('materials_section_id_idx').on(table.sectionId),
		index('materials_file_id_idx').on(table.fileId)
	]
);

export const assignments = sqliteTable(
	'assignments',
	{
		id: text('id').primaryKey(),
		sectionId: text('section_id')
			.notNull()
			.references(() => sections.id, RESTRICT),
		title: text('title').notNull(),
		instructions: text('instructions').notNull(),
		kind: text('kind', { enum: ASSIGNMENT_KINDS }).notNull(),
		dueAt: integer('due_at', TIMESTAMP).notNull(),
		closedAt: integer('closed_at', TIMESTAMP),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [
		index('assignments_section_id_idx').on(table.sectionId),
		check('assignments_kind_check', sql`${table.kind} in ('individual', 'group')`)
	]
);

export const assignmentAttachments = sqliteTable(
	'assignment_attachments',
	{
		assignmentId: text('assignment_id')
			.notNull()
			.references(() => assignments.id, RESTRICT),
		position: integer('position').notNull(),
		fileId: text('file_id')
			.notNull()
			.unique()
			.references(() => files.id, RESTRICT)
	},
	(table) => [
		primaryKey({ columns: [table.assignmentId, table.position] }),
		check('assignment_attachments_position_check', sql`${table.position} between 0 and 2`)
	]
);

export const assignmentGroups = sqliteTable(
	'assignment_groups',
	{
		id: text('id').primaryKey(),
		assignmentId: text('assignment_id')
			.notNull()
			.references(() => assignments.id, RESTRICT),
		name: text('name').notNull(),
		nameKey: text('name_key').notNull(),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [
		uniqueIndex('assignment_groups_id_assignment_unique').on(table.id, table.assignmentId),
		uniqueIndex('assignment_groups_assignment_name_unique').on(table.assignmentId, table.nameKey)
	]
);

export const assignmentGroupMembers = sqliteTable(
	'assignment_group_members',
	{
		assignmentId: text('assignment_id').notNull(),
		studentId: text('student_id')
			.notNull()
			.references(() => users.id, RESTRICT),
		groupId: text('group_id').notNull()
	},
	(table) => [
		primaryKey({ columns: [table.assignmentId, table.studentId] }),
		foreignKey({
			name: 'assignment_group_members_group_fk',
			columns: [table.groupId, table.assignmentId],
			foreignColumns: [assignmentGroups.id, assignmentGroups.assignmentId]
		}).onDelete('cascade'),
		index('assignment_group_members_group_id_idx').on(table.groupId)
	]
);

export const submissions = sqliteTable(
	'submissions',
	{
		id: text('id').primaryKey(),
		assignmentId: text('assignment_id')
			.notNull()
			.references(() => assignments.id, RESTRICT),
		studentId: text('student_id').references(() => users.id, RESTRICT),
		groupId: text('group_id').unique(),
		submittedBy: text('submitted_by')
			.notNull()
			.references(() => users.id, RESTRICT),
		submittedAt: integer('submitted_at', TIMESTAMP).notNull(),
		revision: integer('revision').notNull()
	},
	(table) => [
		uniqueIndex('submissions_assignment_student_unique').on(table.assignmentId, table.studentId),
		foreignKey({
			name: 'submissions_group_fk',
			columns: [table.groupId, table.assignmentId],
			foreignColumns: [assignmentGroups.id, assignmentGroups.assignmentId]
		}).onDelete('restrict'),
		check(
			'submissions_owner_check',
			sql`(${table.studentId} is null) <> (${table.groupId} is null)`
		)
	]
);

export const submissionItems = sqliteTable(
	'submission_items',
	{
		submissionId: text('submission_id')
			.notNull()
			.references(() => submissions.id, CASCADE),
		position: integer('position').notNull(),
		fileId: text('file_id')
			.unique()
			.references(() => files.id, RESTRICT),
		url: text('url')
	},
	(table) => [
		primaryKey({ columns: [table.submissionId, table.position] }),
		check('submission_items_position_check', sql`${table.position} between 0 and 2`),
		check(
			'submission_items_content_check',
			sql`(${table.fileId} is null) <> (${table.url} is null)`
		)
	]
);
