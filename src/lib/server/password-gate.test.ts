import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lookUpSession } from '#lib/server/auth.ts';
import {
	count,
	createAccount,
	SAMPLE_KEY,
	send,
	signIn,
	type TestAccount
} from '../../../test/setup.ts';

type BuiltManifest = { manifest: { routes: { id: string; endpoint: unknown }[] } };

const STUDENT_NUMBER = '00012345';
const SESSION = '/api/auth/get-session';
const SIGN_OUT = '/api/auth/sign-out';
const SECTIONS = '/api/sections';
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'];
const OPEN_ENDPOINTS = [
	'GET /api/auth/get-session',
	'POST /api/auth/sign-out',
	'POST /api/password-changes'
];
const REFUSAL = {
	error: {
		code: 'password_change_required',
		message: 'The password must be changed before anything else is allowed',
		status: 403,
		fields: []
	}
};
const SESSION_QUERY = 'from "sessions"';

const BUILD = import.meta.glob<BuiltManifest>(
	'../../../.cloudflare/output/v1/workers/default/bundle/server/manifest-full.js',
	{ eager: true }
);
const ENDPOINT_ROUTES = Object.values(BUILD)
	.flatMap(({ manifest }) => manifest.routes)
	.filter(({ endpoint }) => endpoint)
	.map(({ id }) => id);

let student: TestAccount;

function addressOf(routeId: string): string {
	return routeId.replace(/\[[^\]]+\]/g, 'sample');
}

function call(method: string, path: string, headers: Record<string, string> = {}) {
	const body = method === 'GET' || method === 'HEAD' ? undefined : {};
	return send(method, path, body, { cookie: student.cookie, ...headers });
}

async function expectRefused(method: string, path: string) {
	const response = await call(method, path);

	expect(response.status, `${method} ${path}`).toBe(403);
	if (method !== 'HEAD') expect(await response.json(), `${method} ${path}`).toEqual(REFUSAL);
}

async function sessionQueries(request: () => Promise<unknown>): Promise<number> {
	const prepare = vi.spyOn(env.DB, 'prepare');
	await request();
	const queries = prepare.mock.calls.filter(([query]) => query.includes(SESSION_QUERY));
	prepare.mockRestore();
	return queries.length;
}

beforeEach(async () => {
	student = await createAccount(STUDENT_NUMBER, 'student');
	await env.DB.prepare('update users set must_change_password = 1 where id = ?')
		.bind(student.id)
		.run();
});

afterEach(() => vi.restoreAllMocks());

describe('an account that must change its password', () => {
	it('is refused by every method of every endpoint in the build', async () => {
		const requests = ENDPOINT_ROUTES.flatMap((routeId) =>
			METHODS.map((method) => ({ method, path: addressOf(routeId) }))
		).filter(({ method, path }) => !OPEN_ENDPOINTS.includes(`${method} ${path}`));

		expect(ENDPOINT_ROUTES).toContain('/api/password-changes');
		expect(requests.length).toBeGreaterThan(METHODS.length);
		for (const { method, path } of requests) await expectRefused(method, path);
		expect(await count('sessions')).toBe(1);
	});

	it('cannot sign in or use an activation link while that session is attached', async () => {
		await expectRefused('POST', '/api/auth/sign-in/username');
		await expectRefused('POST', '/api/setup-link-redemptions');

		expect((await signIn(SAMPLE_KEY, STUDENT_NUMBER)).status).toBe(200);
	});

	it('can check its session and sign out', async () => {
		const session = await call('GET', SESSION);
		expect(await session.json()).toMatchObject({ user: { mustChangePassword: true } });

		expect((await call('POST', SIGN_OUT)).status).toBe(204);
		expect(await count('sessions')).toBe(0);
	});

	it.each([
		['GET', '/api/auth/get-session/extra'],
		['GET', '/api/auth/Get-Session'],
		['POST', SESSION],
		['GET', SIGN_OUT],
		['POST', '/api/auth%2Fsign-out'],
		['POST', '/api/Password-Changes'],
		['POST', '/api/password-changes/extra'],
		['POST', '/api/password-changes-old'],
		['GET', '/api/password-changes/__data.json'],
		['GET', '/%61pi/programs'],
		['GET', '/api/%70rograms']
	])('is refused at %s %s', async (method, path) => {
		await expectRefused(method, path);
	});

	it.each(['/api/programs/', '/api/password-changes/', '/api/auth/sign-out/'])(
		'is only sent to the address without the slash from %s',
		async (path) => {
			const response = await call('POST', path);

			expect(response.status).toBe(308);
			expect(await response.text()).toBe('');
			expect(await count('sessions')).toBe(1);
		}
	);

	it('gets no API answer from an address in capital letters', async () => {
		const response = await call('GET', '/API/programs');

		expect(response.status).toBe(404);
		expect(await response.text()).not.toContain('programs":');
	});

	it('is open again once the flag is gone', async () => {
		await env.DB.prepare('update users set must_change_password = 0').run();

		expect((await call('GET', SECTIONS)).status).toBe(200);
	});
});

describe('the session check of one request', () => {
	it('reads the session once for the gate and the endpoint together', async () => {
		await env.DB.prepare('update users set must_change_password = 0').run();

		expect(await sessionQueries(() => call('GET', SECTIONS))).toBe(1);
	});

	it('reads no session for a request without a cookie', async () => {
		const queries = await sessionQueries(() => send('GET', SECTIONS));

		expect(queries).toBe(0);
	});

	it('is not reused by another request', async () => {
		const headers = new Headers({ cookie: student.cookie });
		expect((await lookUpSession(headers)).user).not.toBeNull();
		await env.DB.prepare('delete from sessions').run();

		expect((await lookUpSession(headers)).user).not.toBeNull();
		expect((await lookUpSession(new Headers(headers))).user).toBeNull();
		expect((await call('GET', SECTIONS)).status).toBe(401);
	});
});
