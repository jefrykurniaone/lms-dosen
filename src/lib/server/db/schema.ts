import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const USER_ROLES = ['lecturer', 'student'] as const;
export type UserRole = (typeof USER_ROLES)[number];

const TIMESTAMP = { mode: 'timestamp_ms' } as const;
const BOOLEAN = { mode: 'boolean' } as const;
const CASCADE = { onDelete: 'cascade' } as const;

export const users = sqliteTable(
	'users',
	{
		id: text('id').primaryKey(),
		name: text('name').notNull(),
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
