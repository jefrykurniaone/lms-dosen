import { sql } from 'drizzle-orm';
import {
	check,
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex
} from 'drizzle-orm/sqlite-core';

export const USER_ROLES = ['lecturer', 'student'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const TERM_PARITIES = ['odd', 'even'] as const;
export type TermParity = (typeof TERM_PARITIES)[number];

export const ENROLLMENT_STATUSES = ['active', 'removed'] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

const TIMESTAMP = { mode: 'timestamp_ms' } as const;
const BOOLEAN = { mode: 'boolean' } as const;
const CASCADE = { onDelete: 'cascade' } as const;
const RESTRICT = { onDelete: 'restrict' } as const;

export const users = sqliteTable(
	'users',
	{
		id: text('id').primaryKey(),
		name: text('name').notNull(),
		titlePrefix: text('title_prefix'),
		titleSuffix: text('title_suffix'),
		email: text('email').notNull().unique(),
		emailVerified: integer('email_verified', BOOLEAN).notNull().default(false),
		image: text('image'),
		username: text('username').notNull().unique(),
		displayUsername: text('display_username'),
		role: text('role', { enum: USER_ROLES }).notNull(),
		mustChangePassword: integer('must_change_password', BOOLEAN).notNull().default(false),
		failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
		lockedUntil: integer('locked_until', TIMESTAMP),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [check('users_role_check', sql`${table.role} in ('lecturer', 'student')`)]
);

export const sessions = sqliteTable(
	'sessions',
	{
		id: text('id').primaryKey(),
		token: text('token').notNull().unique(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, CASCADE),
		expiresAt: integer('expires_at', TIMESTAMP).notNull(),
		ipAddress: text('ip_address'),
		userAgent: text('user_agent'),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [index('sessions_user_id_idx').on(table.userId)]
);

export const accounts = sqliteTable(
	'accounts',
	{
		id: text('id').primaryKey(),
		accountId: text('account_id').notNull(),
		providerId: text('provider_id').notNull(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, CASCADE),
		accessToken: text('access_token'),
		refreshToken: text('refresh_token'),
		idToken: text('id_token'),
		accessTokenExpiresAt: integer('access_token_expires_at', TIMESTAMP),
		refreshTokenExpiresAt: integer('refresh_token_expires_at', TIMESTAMP),
		scope: text('scope'),
		password: text('password'),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [uniqueIndex('accounts_user_provider_unique').on(table.userId, table.providerId)]
);

export const verifications = sqliteTable(
	'verifications',
	{
		id: text('id').primaryKey(),
		identifier: text('identifier').notNull(),
		value: text('value').notNull(),
		expiresAt: integer('expires_at', TIMESTAMP).notNull(),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [index('verifications_identifier_idx').on(table.identifier)]
);

export const setupLinks = sqliteTable(
	'setup_links',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, CASCADE),
		tokenHash: text('token_hash').notNull().unique(),
		expiresAt: integer('expires_at', TIMESTAMP).notNull(),
		redeemedAt: integer('redeemed_at', TIMESTAMP),
		redemptionId: text('redemption_id').unique(),
		createdAt: integer('created_at', TIMESTAMP).notNull()
	},
	(table) => [index('setup_links_user_id_idx').on(table.userId)]
);

export const programs = sqliteTable('programs', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	nameKey: text('name_key').notNull().unique(),
	createdAt: integer('created_at', TIMESTAMP).notNull(),
	updatedAt: integer('updated_at', TIMESTAMP).notNull()
});

export const courses = sqliteTable(
	'courses',
	{
		id: text('id').primaryKey(),
		programId: text('program_id').references(() => programs.id, RESTRICT),
		name: text('name').notNull(),
		nameKey: text('name_key').notNull(),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [
		uniqueIndex('courses_program_name_unique').on(table.programId, table.nameKey),
		uniqueIndex('courses_shared_name_unique')
			.on(table.nameKey)
			.where(sql`${table.programId} is null`)
	]
);

export const terms = sqliteTable(
	'terms',
	{
		id: text('id').primaryKey(),
		startYear: integer('start_year').notNull(),
		parity: text('parity', { enum: TERM_PARITIES }).notNull(),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [
		uniqueIndex('terms_year_parity_unique').on(table.startYear, table.parity),
		check('terms_parity_check', sql`${table.parity} in ('odd', 'even')`)
	]
);

export const sections = sqliteTable(
	'sections',
	{
		id: text('id').primaryKey(),
		lecturerId: text('lecturer_id')
			.notNull()
			.references(() => users.id, RESTRICT),
		courseId: text('course_id')
			.notNull()
			.references(() => courses.id, RESTRICT),
		programId: text('program_id')
			.notNull()
			.references(() => programs.id, RESTRICT),
		termId: text('term_id')
			.notNull()
			.references(() => terms.id, RESTRICT),
		name: text('name').notNull(),
		nameKey: text('name_key').notNull(),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [
		uniqueIndex('sections_lecturer_identity_unique').on(
			table.lecturerId,
			table.termId,
			table.courseId,
			table.programId,
			table.nameKey
		),
		index('sections_course_id_idx').on(table.courseId),
		index('sections_program_id_idx').on(table.programId),
		index('sections_term_id_idx').on(table.termId)
	]
);

export const enrollments = sqliteTable(
	'enrollments',
	{
		id: text('id').primaryKey(),
		sectionId: text('section_id')
			.notNull()
			.references(() => sections.id, RESTRICT),
		studentId: text('student_id')
			.notNull()
			.references(() => users.id, RESTRICT),
		status: text('status', { enum: ENROLLMENT_STATUSES }).notNull(),
		createdAt: integer('created_at', TIMESTAMP).notNull(),
		updatedAt: integer('updated_at', TIMESTAMP).notNull()
	},
	(table) => [
		uniqueIndex('enrollments_section_student_unique').on(table.sectionId, table.studentId),
		index('enrollments_student_id_idx').on(table.studentId),
		check('enrollments_status_check', sql`${table.status} in ('active', 'removed')`)
	]
);

export const studentImportBatches = sqliteTable(
	'student_import_batches',
	{
		sectionId: text('section_id')
			.notNull()
			.references(() => sections.id, CASCADE),
		importId: text('import_id').notNull(),
		batchNumber: integer('batch_number').notNull(),
		claimId: text('claim_id').notNull(),
		requestHash: text('request_hash').notNull(),
		outcomes: text('outcomes').notNull(),
		createdAt: integer('created_at', TIMESTAMP).notNull()
	},
	(table) => [primaryKey({ columns: [table.sectionId, table.importId, table.batchNumber] })]
);
