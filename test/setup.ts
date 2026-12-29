import { applyD1Migrations, reset } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { beforeAll, beforeEach } from 'vitest';
import {
	hashSetupToken,
	issueSetupLinkStatements,
	newSetupToken
} from '#lib/server/setup-links.ts';

export const ORIGIN = 'https://lms.example';
export const SAMPLE_USERNAME = 'dosen.contoh';
export const SAMPLE_NAME = 'Dosen Contoh';
export const SAMPLE_KEY = 'a'.repeat(64);
export const OTHER_KEY = 'b'.repeat(64);

const TABLES = ['users', 'accounts', 'sessions', 'setup_links', 'verifications'];

beforeAll(async () => {
	await exports.default!.fetch(`${ORIGIN}/api/health`);
});

beforeEach(async () => {
	await reset();
	await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

export function send(
	method: string,
	path: string,
	body?: unknown,
	headers: Record<string, string> = {}
): Promise<Response> {
	return exports.default!.fetch(`${ORIGIN}${path}`, {
		method,
		headers: { 'content-type': 'application/json', ...headers },
		body: body === undefined ? undefined : JSON.stringify(body),
		redirect: 'manual'
	});
}

export function signIn(passwordKey: string, username = SAMPLE_USERNAME): Promise<Response> {
	return send('POST', '/api/auth/sign-in/username', { username, passwordKey });
}

export async function issueLink(username = SAMPLE_USERNAME, now = new Date()): Promise<string> {
	const token = newSetupToken();
	const statements = issueSetupLinkStatements({
		userId: crypto.randomUUID(),
		linkId: crypto.randomUUID(),
		username,
		name: SAMPLE_NAME,
		tokenHash: await hashSetupToken(token),
		now
	});
	await env.DB.batch(statements.map(({ sql, params }) => env.DB.prepare(sql).bind(...params)));
	return token;
}

export async function createLecturer(passwordKey = SAMPLE_KEY): Promise<void> {
	const token = await issueLink();
	await send('POST', '/api/setup-link-redemptions', {
		token,
		username: SAMPLE_USERNAME,
		passwordKey
	});
}

export async function count(table: string): Promise<number | null> {
	return env.DB.prepare(`select count(*) as total from ${table}`).first('total');
}

export async function everyStoredValue(): Promise<string> {
	const rows = await Promise.all(
		TABLES.map((table) => env.DB.prepare(`select * from ${table}`).all())
	);
	return JSON.stringify(rows.map(({ results }) => results));
}
