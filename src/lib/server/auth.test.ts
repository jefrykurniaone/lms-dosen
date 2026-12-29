import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	count,
	createLecturer,
	OTHER_KEY,
	SAMPLE_KEY,
	SAMPLE_NAME,
	SAMPLE_USERNAME,
	send,
	signIn
} from '../../../test/setup.ts';
import { getAuth, requireSession, revokeSessions, SESSION_TTL_SECONDS } from './auth.ts';
import { MAX_FAILED_ATTEMPTS } from './login-attempts.ts';

type Endpoint = { path?: string; options: { method: string | string[] } };

const SIGN_IN = '/api/auth/sign-in/username';
const SESSION = '/api/auth/get-session';
const SIGN_OUT = '/api/auth/sign-out';
const OTHER_SITE = { origin: 'https://other.example' };
const NOW = new Date('2026-03-02T01:00:00.000Z');
const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;
const ALL_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'];
const USED_ENDPOINTS = ['POST /sign-in/username', 'POST /sign-out', 'GET /get-session'];
const NOBODY = { user: null };
const INVALID_CREDENTIALS = {
	error: {
		code: 'invalid_credentials',
		message: 'Username or password is incorrect, or the account is locked',
		status: 401,
		fields: []
	}
};
const NOT_FOUND = {
	error: { code: 'not_found', message: 'Resource not found', status: 404, fields: [] }
};

async function sessionCookie(): Promise<string> {
	const cookies = (await signIn(SAMPLE_KEY)).headers.getSetCookie();
	return cookies.map((cookie) => cookie.split(';')[0]).join('; ');
}

async function sessionOf(cookie?: string): Promise<unknown> {
	return (await send('GET', SESSION, undefined, cookie ? { cookie } : {})).json();
}

async function answer(response: Response) {
	return {
		status: response.status,
		body: await response.json(),
		headers: [...response.headers.keys()].toSorted()
	};
}

function routableEndpoints(): { path: string; methods: string[] }[] {
	return Object.values(getAuth().api as unknown as Record<string, Endpoint>)
		.filter((endpoint) => endpoint.path !== undefined)
		.map(({ path, options }) => ({ path: String(path), methods: [options.method].flat() }));
}

function at(now: Date) {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(now);
}

afterEach(() => {
	vi.useRealTimers();
});

describe('POST /api/auth/sign-in/username', () => {
	it('opens a session of 7 days in a cookie that scripts cannot read', async () => {
		await createLecturer();

		const response = await signIn(SAMPLE_KEY, '  Dosen.Contoh ');

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			user: {
				id: expect.any(String) as string,
				username: SAMPLE_USERNAME,
				name: SAMPLE_NAME,
				role: 'lecturer',
				mustChangePassword: false
			}
		});
		expect(SESSION_TTL_SECONDS).toBe(7 * 24 * 60 * 60);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.getSetCookie()).toEqual([
			expect.stringMatching(
				/^__Secure-[^=]+=[^;]+; Max-Age=604800; Path=\/; HttpOnly; Secure; SameSite=Lax$/
			)
		]);
	});

	it('answers an unknown username, a wrong password and a locked account identically', async () => {
		await createLecturer();

		const unknown = await answer(await signIn(SAMPLE_KEY, 'tidak.ada'));
		const wrong = await answer(await signIn(OTHER_KEY));
		for (let attempt = 1; attempt < MAX_FAILED_ATTEMPTS; attempt += 1) await signIn(OTHER_KEY);
		const locked = await answer(await signIn(SAMPLE_KEY));

		expect(unknown).toEqual({ status: 401, body: INVALID_CREDENTIALS, headers: ['content-type'] });
		expect(wrong).toEqual(unknown);
		expect(locked).toEqual(unknown);
		expect(await count('sessions')).toBe(0);
	});

	it.each([
		[{}, ['username', 'passwordKey']],
		[[], ['username', 'passwordKey']],
		[{ username: '', passwordKey: SAMPLE_KEY }, ['username']],
		[{ username: 'x'.repeat(65), passwordKey: SAMPLE_KEY }, ['username']],
		[{ username: SAMPLE_USERNAME, passwordKey: 'Kopi-Tubruk-2026' }, ['passwordKey']],
		[{ username: SAMPLE_USERNAME, password: 'Kopi-Tubruk-2026' }, ['passwordKey']]
	])('answers 422 for the body %j without counting an attempt', async (body, fields) => {
		await createLecturer();

		const response = await send('POST', SIGN_IN, body);

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			error: {
				code: 'validation_failed',
				fields: fields.map((field) => ({ field, code: 'invalid' }))
			}
		});
		expect(await env.DB.prepare('select failed_login_attempts from users').first()).toEqual({
			failed_login_attempts: 0
		});
	});

	it('refuses a request from another site', async () => {
		await createLecturer();
		const credentials = { username: SAMPLE_USERNAME, passwordKey: SAMPLE_KEY };

		const response = await send('POST', SIGN_IN, credentials, OTHER_SITE);

		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ error: { code: 'cross_site_request' } });
		expect(await count('sessions')).toBe(0);
	});
});

describe('GET /api/auth/get-session and POST /api/auth/sign-out', () => {
	it('returns the signed-in user, and nobody after sign-out', async () => {
		await createLecturer();
		const cookie = await sessionCookie();

		const session = await send('GET', SESSION, undefined, { cookie });
		expect(session.status).toBe(200);
		expect(session.headers.get('cache-control')).toBe('no-store');
		expect(await session.json()).toMatchObject({
			user: { username: SAMPLE_USERNAME, role: 'lecturer' }
		});

		const signedOut = await send('POST', SIGN_OUT, {}, { cookie });
		expect(signedOut.status).toBe(204);
		expect(signedOut.headers.getSetCookie().join('\n')).toMatch(/session_token=; Max-Age=0/);
		expect(await count('sessions')).toBe(0);
		expect(await sessionOf(cookie)).toEqual(NOBODY);
	});

	it('returns nobody without a cookie, with a forged cookie, and after 7 days', async () => {
		at(NOW);
		await createLecturer();
		const cookie = await sessionCookie();

		expect(await sessionOf()).toEqual(NOBODY);
		expect(await sessionOf(cookie.replace(/=[^.]+\./, `=${'x'.repeat(32)}.`))).toEqual(NOBODY);

		at(new Date(NOW.getTime() + SESSION_TTL_MS - 1000));
		expect(await sessionOf(cookie)).toMatchObject({ user: { username: SAMPLE_USERNAME } });

		at(new Date(NOW.getTime() + SESSION_TTL_MS + 1000));
		expect(await sessionOf(cookie)).toEqual(NOBODY);
	});

	it('signs out without a session, and refuses a sign-out sent from another site', async () => {
		await createLecturer();
		const cookie = await sessionCookie();

		expect((await send('POST', SIGN_OUT, {})).status).toBe(204);
		expect((await send('POST', SIGN_OUT, {}, { cookie, ...OTHER_SITE })).status).toBe(403);
		expect(await count('sessions')).toBe(1);
	});
});

describe('requireSession and revokeSessions', () => {
	it('gives an endpoint the user and the role, or throws 401', async () => {
		await createLecturer();
		const cookie = await sessionCookie();

		expect(await requireSession(new Headers({ cookie }))).toMatchObject({
			username: SAMPLE_USERNAME,
			role: 'lecturer',
			mustChangePassword: false
		});
		await expect(requireSession(new Headers())).rejects.toMatchObject({
			status: 401,
			code: 'unauthenticated'
		});
	});

	it('ends every session of the user at once', async () => {
		await createLecturer();
		const cookie = await sessionCookie();
		await sessionCookie();
		const userId = await env.DB.prepare('select id from users').first<string>('id');

		await revokeSessions(String(userId));

		expect(await count('sessions')).toBe(0);
		await expect(requireSession(new Headers({ cookie }))).rejects.toMatchObject({ status: 401 });
	});
});

describe('Better Auth endpoints of the installed version', () => {
	it('are the ones this test was written against', () => {
		const listed = routableEndpoints().map(({ methods, path }) => `${methods.join(',')} ${path}`);

		expect(listed.toSorted()).toEqual([
			'GET /account-info',
			'GET /delete-user/callback',
			'GET /error',
			'GET /list-accounts',
			'GET /list-sessions',
			'GET /ok',
			'GET /reset-password/:token',
			'GET /verify-email',
			'GET,POST /callback/:id',
			'GET,POST /get-session',
			'POST /change-email',
			'POST /change-password',
			'POST /delete-user',
			'POST /get-access-token',
			'POST /is-username-available',
			'POST /link-social',
			'POST /refresh-token',
			'POST /request-password-reset',
			'POST /reset-password',
			'POST /revoke-other-sessions',
			'POST /revoke-session',
			'POST /revoke-sessions',
			'POST /send-verification-email',
			'POST /sign-in/email',
			'POST /sign-in/social',
			'POST /sign-in/username',
			'POST /sign-out',
			'POST /sign-up/email',
			'POST /unlink-account',
			'POST /update-session',
			'POST /update-user',
			'POST /verify-password'
		]);
	});

	it('answer 404 on every path and method that the app does not use', async () => {
		await createLecturer();
		const cookie = await sessionCookie();
		const body = { username: SAMPLE_USERNAME, passwordKey: SAMPLE_KEY, password: SAMPLE_KEY };
		const requests = routableEndpoints().flatMap(({ path }) =>
			ALL_METHODS.map((method) => ({ method, path: path.replace(/:\w+/g, 'sample') }))
		);
		const unused = requests.filter(
			({ method, path }) => !USED_ENDPOINTS.includes(`${method} ${path}`)
		);
		expect(unused).toHaveLength(requests.length - USED_ENDPOINTS.length);

		for (const { method, path } of unused) {
			const hasBody = method !== 'GET' && method !== 'HEAD';
			const response = await send(method, `/api/auth${path}`, hasBody ? body : undefined, {
				cookie
			});

			expect(response.status, `${method} ${path}`).toBe(404);
			if (method !== 'HEAD') expect(await response.json(), `${method} ${path}`).toEqual(NOT_FOUND);
		}
		expect(await count('sessions')).toBe(1);
		expect(await count('users')).toBe(1);
	});
});
