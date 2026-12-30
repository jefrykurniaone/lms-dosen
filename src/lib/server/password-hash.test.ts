import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	getAuth,
	MINIMUM_SECRET_LENGTH,
	TEST_SECRET_PREFIX,
	usableSecret
} from '#lib/server/auth.ts';
import { hashPasswordKey, verifyPasswordKey } from '#lib/server/password-hash.ts';
import {
	count,
	createLecturer,
	everyStoredValue,
	OTHER_KEY as WRONG_KEY,
	SAMPLE_KEY,
	SAMPLE_USERNAME,
	send,
	signIn
} from '../../../test/setup.ts';

const SECRET = 'insecure-test-only-server-secret-0123456789';
const PASSWORD_KEY = '1523c35e55267a8808fedf63d6747a40bbfdb1660acb981ab9ac22e2806095fb';
const EXPECTED_HASH = '4a68de3a100841981a175703033da911eb02652e099d6ab5c7bb8e8d53e6d8fa';
const OTHER_KEY = 'f'.repeat(64);
const WORKING_SECRET = env.SERVER_SECRET;

describe('hashPasswordKey', () => {
	it('matches the value computed by an independent HMAC-SHA256 over the key bytes', async () => {
		expect(await hashPasswordKey(SECRET, PASSWORD_KEY)).toBe(EXPECTED_HASH);
	});

	it('gives another hash under another secret', async () => {
		expect(await hashPasswordKey(`${SECRET}!`, PASSWORD_KEY)).not.toBe(EXPECTED_HASH);
	});
});

describe('verifyPasswordKey', () => {
	it('accepts the key that produced the stored hash', async () => {
		expect(await verifyPasswordKey(SECRET, PASSWORD_KEY, EXPECTED_HASH)).toBe(true);
	});

	it('rejects another key', async () => {
		expect(await verifyPasswordKey(SECRET, OTHER_KEY, EXPECTED_HASH)).toBe(false);
	});

	it('rejects the right key under another secret', async () => {
		expect(await verifyPasswordKey(`${SECRET}!`, PASSWORD_KEY, EXPECTED_HASH)).toBe(false);
	});

	it.each(['', 'not-a-hash', EXPECTED_HASH.slice(2), EXPECTED_HASH.toUpperCase()])(
		'rejects the malformed stored hash %j',
		async (storedHash) => {
			expect(await verifyPasswordKey(SECRET, PASSWORD_KEY, storedHash)).toBe(false);
		}
	);
});

describe('the server secret', () => {
	const RANDOM_SECRET = 'k9Zq3vX7mB2nL5tR8wY1cF4hJ6pD0sGa';
	const misconfigured = (detail: RegExp): unknown =>
		expect.objectContaining({
			status: 500,
			code: 'server_misconfigured',
			cause: expect.objectContaining({
				message: expect.stringMatching(detail) as unknown
			}) as unknown
		});

	afterEach(() => {
		vi.restoreAllMocks();
		env.SERVER_SECRET = WORKING_SECRET;
	});

	it.each([undefined, '', 'short', 'x'.repeat(MINIMUM_SECRET_LENGTH - 1)])(
		'is refused when it is %j, with a message that names the setting',
		(secret) => {
			expect(MINIMUM_SECRET_LENGTH).toBe(32);
			expect(() => usableSecret(secret, 'production')).toThrow(
				misconfigured(/SERVER_SECRET is (missing|too short).*32 characters/)
			);
		}
	);

	it('is accepted from 32 characters', () => {
		expect(usableSecret(RANDOM_SECRET, 'production')).toBe(RANDOM_SECRET);
	});

	it.each(['production', 'development', 'uji', ''])(
		'is refused in mode %j when it is the public test value',
		(mode) => {
			expect(env.SERVER_SECRET.startsWith(TEST_SECRET_PREFIX)).toBe(true);
			expect(() => usableSecret(env.SERVER_SECRET, mode)).toThrow(
				misconfigured(/reserved for automated tests/)
			);
		}
	);

	it.each(['test', 'e2e'])('may be the public test value in mode %j', (mode) => {
		expect(usableSecret(env.SERVER_SECRET, mode)).toBe(env.SERVER_SECRET);
	});

	it.each(['', 'short'])('makes every API address answer 500 when it is %j', async (secret) => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

		env.SERVER_SECRET = secret;

		const responses = await Promise.all([
			send('GET', '/api/health'),
			signIn(SAMPLE_KEY),
			send('GET', '/api/auth/get-session')
		]);

		for (const response of responses) {
			expect(response.status).toBe(500);
			expect(await response.json()).toEqual({
				error: {
					code: 'server_misconfigured',
					message: 'Server configuration is incomplete',
					status: 500,
					fields: []
				}
			});
		}
		expect(JSON.stringify(logged.mock.calls[0])).toMatch(/SERVER_SECRET is (missing|too short)/);
	});
});

describe('password material', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		env.SERVER_SECRET = WORKING_SECRET;
	});

	it('is neither stored nor logged by the server', async () => {
		const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
			vi.spyOn(console, level).mockImplementation(() => undefined)
		);

		await createLecturer();
		await signIn(WRONG_KEY);
		await signIn(SAMPLE_KEY);
		env.SERVER_SECRET = '';
		await signIn(SAMPLE_KEY);
		env.SERVER_SECRET = WORKING_SECRET;

		const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
		const storedHash = await hashPasswordKey(WORKING_SECRET, SAMPLE_KEY);
		const stored = await everyStoredValue();
		expect(logged).toContain('SERVER_SECRET is missing');
		for (const secretValue of [SAMPLE_KEY, WRONG_KEY, storedHash, WORKING_SECRET]) {
			expect(logged).not.toContain(secretValue);
		}
		expect(stored).not.toContain(SAMPLE_KEY);
		expect(stored).not.toContain(WRONG_KEY);
		expect(stored).toContain(storedHash);
	});

	it('cannot be checked or set through the functions of Better Auth', async () => {
		await createLecturer();
		const { api } = getAuth();
		const email = await env.DB.prepare('select email from users').first<string>('email');
		const password = SAMPLE_KEY;

		await expect(
			api.signInUsername({ body: { username: SAMPLE_USERNAME, password } })
		).rejects.toThrow();
		await expect(api.signInEmail({ body: { email: String(email), password } })).rejects.toThrow();
		await expect(
			api.signUpEmail({ body: { email: 'baru@accounts.invalid', password, name: 'Akun Baru' } })
		).rejects.toThrow();

		expect(await count('sessions')).toBe(0);
		expect(await count('users')).toBe(1);
	});
});
