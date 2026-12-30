import { bytesToHex } from '#lib/password-key.ts';

export type SqlStatement = { sql: string; params: string[] };

type IssueInput = {
	userId: string;
	linkId: string;
	username: string;
	name: string;
	tokenHash: string;
	now: Date;
};

type RedeemInput = { token: string; username: string; passwordHash: string; now: Date };

export const SETUP_LINK_TTL_MS = 60 * 60 * 1000;
export const INTERNAL_EMAIL_DOMAIN = 'accounts.invalid';

const TOKEN_BYTES = 32;
const SETUP_TOKEN = /^[0-9a-f]{64}$/;
const LECTURER_ID = `(select id from users where username = ? and role = 'lecturer')`;
const REDEEMED_USER_ID = `(select user_id from setup_links where redemption_id = ?)`;

export function internalEmail(userId: string): string {
	return `${userId}@${INTERNAL_EMAIL_DOMAIN}`;
}

export function newSetupToken(): string {
	return bytesToHex(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)).buffer);
}

export function isSetupToken(value: unknown): value is string {
	return typeof value === 'string' && SETUP_TOKEN.test(value);
}

export async function hashSetupToken(token: string): Promise<string> {
	return bytesToHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
}

export function issueSetupLinkStatements(input: IssueInput): SqlStatement[] {
	const { userId, linkId, username, name, tokenHash } = input;
	const now = String(input.now.getTime());
	const expiresAt = String(input.now.getTime() + SETUP_LINK_TTL_MS);
	return [
		{
			sql: `insert into users (id, name, email, username, display_username, role, created_at, updated_at) values (?, ?, ?, ?, ?, 'lecturer', cast(? as integer), cast(? as integer)) on conflict (username) do nothing`,
			params: [userId, name, internalEmail(userId), username, username, now, now]
		},
		{
			sql: `update users set failed_login_attempts = 0, locked_until = null, updated_at = cast(? as integer) where id = ${LECTURER_ID}`,
			params: [now, username]
		},
		{ sql: `delete from sessions where user_id = ${LECTURER_ID}`, params: [username] },
		{ sql: `delete from setup_links where user_id = ${LECTURER_ID}`, params: [username] },
		{
			sql: `insert into setup_links (id, user_id, token_hash, expires_at, created_at) values (?, ${LECTURER_ID}, ?, cast(? as integer), cast(? as integer))`,
			params: [linkId, username, tokenHash, expiresAt, now]
		}
	];
}

function redeemStatements(input: RedeemInput, tokenHash: string, redemptionId: string) {
	const now = input.now.getTime();
	return [
		{
			sql: `update setup_links set redeemed_at = ?, redemption_id = ? where token_hash = ? and redeemed_at is null and expires_at > ? and user_id = (select id from users where username = ?)`,
			params: [now, redemptionId, tokenHash, now, input.username]
		},
		{
			sql: `insert into accounts (id, account_id, provider_id, user_id, password, created_at, updated_at) select ?, user_id, 'credential', user_id, ?, ?, ? from setup_links where redemption_id = ? on conflict (user_id, provider_id) do update set password = excluded.password, updated_at = excluded.updated_at`,
			params: [crypto.randomUUID(), input.passwordHash, now, now, redemptionId]
		},
		{ sql: `delete from sessions where user_id = ${REDEEMED_USER_ID}`, params: [redemptionId] },
		{
			sql: `update users set failed_login_attempts = 0, locked_until = null, must_change_password = 0, updated_at = ? where id = ${REDEEMED_USER_ID}`,
			params: [now, redemptionId]
		}
	];
}

export async function redeemSetupLink(database: D1Database, input: RedeemInput): Promise<boolean> {
	const tokenHash = await hashSetupToken(input.token);
	const statements = redeemStatements(input, tokenHash, crypto.randomUUID());
	const [claim] = await database.batch(
		statements.map(({ sql, params }) => database.prepare(sql).bind(...params))
	);
	return claim?.meta.changes === 1;
}
