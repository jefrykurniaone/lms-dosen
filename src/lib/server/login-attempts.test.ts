import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	attemptPassword,
	clearLoginLock,
	LOCK_DURATION_MS,
	MAX_FAILED_ATTEMPTS
} from '#lib/server/login-attempts.ts';
import { hashPasswordKey } from '#lib/server/password-hash.ts';
import { count, OTHER_KEY, SAMPLE_KEY, send, signIn } from '../../../test/setup.ts';

const USERNAME = 'dosen.contoh';
const USER_ID = 'user-1';
const STORED_HASH = 'stored-hash-of-the-sample-account';
const NOW = new Date('2026-03-02T01:00:00.000Z');
const CONCURRENT_GUESSES = 20;

const accept = () => Promise.resolve(true);
const reject = () => Promise.resolve(false);

function after(milliseconds: number): Date {
	return new Date(NOW.getTime() + milliseconds);
}

async function lockState() {
	return env.DB.prepare(
		'select failed_login_attempts as failed, locked_until as lockedUntil from users where id = ?'
	)
		.bind(USER_ID)
		.first<{ failed: number; lockedUntil: number | null }>();
}

async function failTimes(count: number, now = NOW) {
	for (let attempt = 0; attempt < count; attempt += 1) {
		await attemptPassword({ username: USERNAME, now, check: reject });
	}
}

beforeEach(async () => {
	await env.DB.batch([
		env.DB.prepare(
			`insert into users (id, name, email, username, role, created_at, updated_at) values (?, 'Dosen Contoh', 'user-1@accounts.invalid', ?, 'lecturer', 1, 1)`
		).bind(USER_ID, USERNAME),
		env.DB.prepare(
			`insert into accounts (id, account_id, provider_id, user_id, password, created_at, updated_at) values ('account-1', ?, 'credential', ?, ?, 1, 1)`
		).bind(USER_ID, USER_ID, STORED_HASH)
	]);
});

describe('attemptPassword', () => {
	it('locks for 15 minutes after 5 failures', () => {
		expect(MAX_FAILED_ATTEMPTS).toBe(5);
		expect(LOCK_DURATION_MS).toBe(15 * 60 * 1000);
	});

	it('returns the user when the check passes and forgets earlier failures', async () => {
		await failTimes(3);

		const user = await attemptPassword({ username: USERNAME, now: NOW, check: accept });

		expect(user).toMatchObject({ id: USER_ID, username: USERNAME, role: 'lecturer' });
		expect(user).not.toHaveProperty('storedHash');
		expect(await lockState()).toEqual({ failed: 0, lockedUntil: null });
	});

	it('hands the stored hash to the check only after the attempt is counted', async () => {
		let failedWhenChecked: number | undefined;

		await attemptPassword({
			username: USERNAME,
			now: NOW,
			check: async (storedHash) => {
				expect(storedHash).toBe(STORED_HASH);
				failedWhenChecked = (await lockState())?.failed;
				return false;
			}
		});

		expect(failedWhenChecked).toBe(1);
	});

	it('never succeeds for an unknown username, whatever the check answers', async () => {
		const received: (string | null)[] = [];

		const user = await attemptPassword({
			username: 'tidak.ada',
			now: NOW,
			check: (storedHash) => {
				received.push(storedHash);
				return Promise.resolve(true);
			}
		});

		expect(user).toBeNull();
		expect(received).toEqual([null]);
	});

	it('never succeeds for an account without a password', async () => {
		await env.DB.exec('update accounts set password = null');

		expect(await attemptPassword({ username: USERNAME, now: NOW, check: accept })).toBeNull();
		expect(await lockState()).toEqual({ failed: 1, lockedUntil: null });
	});

	it('checks at most 5 of 20 concurrent wrong guesses', async () => {
		const checked: (string | null)[] = [];
		const check = (storedHash: string | null) => {
			checked.push(storedHash);
			return Promise.resolve(false);
		};

		const results = await Promise.all(
			Array.from({ length: CONCURRENT_GUESSES }, () =>
				attemptPassword({ username: USERNAME, now: NOW, check })
			)
		);

		expect(results).toEqual(Array.from({ length: CONCURRENT_GUESSES }, () => null));
		expect(checked.filter((storedHash) => storedHash !== null)).toHaveLength(MAX_FAILED_ATTEMPTS);
		expect(checked).toHaveLength(CONCURRENT_GUESSES);
		expect(await lockState()).toEqual({
			failed: MAX_FAILED_ATTEMPTS,
			lockedUntil: NOW.getTime() + LOCK_DURATION_MS
		});
	});

	it('refuses the right password while locked, without seeing the stored hash', async () => {
		await failTimes(MAX_FAILED_ATTEMPTS);
		const received: (string | null)[] = [];

		const user = await attemptPassword({
			username: USERNAME,
			now: after(LOCK_DURATION_MS - 1),
			check: (storedHash) => {
				received.push(storedHash);
				return Promise.resolve(true);
			}
		});

		expect(user).toBeNull();
		expect(received).toEqual([null]);
		expect((await lockState())?.failed).toBe(MAX_FAILED_ATTEMPTS);
	});

	it('accepts the right password once 15 minutes have passed', async () => {
		await failTimes(MAX_FAILED_ATTEMPTS);

		const user = await attemptPassword({
			username: USERNAME,
			now: after(LOCK_DURATION_MS),
			check: accept
		});

		expect(user?.id).toBe(USER_ID);
		expect(await lockState()).toEqual({ failed: 0, lockedUntil: null });
	});

	it('starts counting again after a lock has expired', async () => {
		await failTimes(MAX_FAILED_ATTEMPTS);

		await failTimes(1, after(LOCK_DURATION_MS));

		expect(await lockState()).toEqual({ failed: 1, lockedUntil: null });
	});

	it('lets the fifth attempt in when it is the right password', async () => {
		await failTimes(MAX_FAILED_ATTEMPTS - 1);

		const user = await attemptPassword({ username: USERNAME, now: NOW, check: accept });

		expect(user?.id).toBe(USER_ID);
		expect(await lockState()).toEqual({ failed: 0, lockedUntil: null });
	});

	it('keeps failures that were counted while a success was being checked', async () => {
		const failuresDuringCheck = MAX_FAILED_ATTEMPTS - 1;

		const user = await attemptPassword({
			username: USERNAME,
			now: NOW,
			check: async () => {
				await failTimes(failuresDuringCheck);
				return true;
			}
		});

		expect(user?.id).toBe(USER_ID);
		expect(await lockState()).toEqual({ failed: failuresDuringCheck, lockedUntil: null });

		await failTimes(1);
		expect((await lockState())?.lockedUntil).toBe(NOW.getTime() + LOCK_DURATION_MS);
	});

	it('does not count below zero when two successes overlap', async () => {
		await attemptPassword({
			username: USERNAME,
			now: NOW,
			check: async () => {
				await attemptPassword({ username: USERNAME, now: NOW, check: accept });
				return true;
			}
		});

		expect(await lockState()).toEqual({ failed: 0, lockedUntil: null });
	});
});

describe('clearLoginLock', () => {
	it('unlocks the account and forgets its failures', async () => {
		await failTimes(MAX_FAILED_ATTEMPTS);

		await clearLoginLock(USER_ID);

		expect(await lockState()).toEqual({ failed: 0, lockedUntil: null });
		expect(await attemptPassword({ username: USERNAME, now: NOW, check: accept })).not.toBeNull();
	});
});

describe('signing in over HTTP', () => {
	function at(now: Date) {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(now);
	}

	beforeEach(async () => {
		const storedHash = await hashPasswordKey(env.SERVER_SECRET, SAMPLE_KEY);
		await env.DB.prepare('update accounts set password = ?').bind(storedHash).run();
		at(NOW);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('counts 5 of 20 concurrent wrong guesses, then refuses the right password', async () => {
		const responses = await Promise.all(
			Array.from({ length: CONCURRENT_GUESSES }, () => signIn(OTHER_KEY))
		);

		expect(new Set(responses.map(({ status }) => status))).toEqual(new Set([401]));
		expect(await lockState()).toEqual({
			failed: MAX_FAILED_ATTEMPTS,
			lockedUntil: NOW.getTime() + LOCK_DURATION_MS
		});
		expect((await signIn(SAMPLE_KEY)).status).toBe(401);
		expect(await count('sessions')).toBe(0);
	});

	it('keeps the right password out until 15 minutes have passed', async () => {
		for (let attempt = 0; attempt < MAX_FAILED_ATTEMPTS; attempt += 1) await signIn(OTHER_KEY);

		at(after(LOCK_DURATION_MS - 1));
		expect((await signIn(SAMPLE_KEY)).status).toBe(401);

		at(after(LOCK_DURATION_MS));
		expect((await signIn(SAMPLE_KEY)).status).toBe(200);
		expect(await lockState()).toEqual({ failed: 0, lockedUntil: null });
	});

	it.each([
		'/api/auth/sign-in/username/',
		'/api/auth//sign-in/username',
		'/api/auth/sign-in//username',
		'/api//auth/sign-in/username',
		'/api/auth/Sign-In/Username',
		'/api/auth/sign-in/username%20',
		'/api/auth/sign-in%2Fusername',
		'/api/auth/sign%2Din/username',
		'/api/auth/./sign-in/username',
		'/api/auth/x/../sign-in/username',
		'/api/auth/sign-in/username;x=1',
		'/api/auth/sign-in/username?x=1',
		'/api/auth/sign-in/email',
		'/api/auth/api/auth/sign-in/username'
	])('never checks a password at %s without counting the attempt', async (path) => {
		const wrong = await send('POST', path, { username: USERNAME, passwordKey: OTHER_KEY });
		const hasReachedSignIn = wrong.status === 401;

		expect([401, 308, 404]).toContain(wrong.status);
		expect((await lockState())?.failed).toBe(hasReachedSignIn ? 1 : 0);

		const right = await send('POST', path, { username: USERNAME, passwordKey: SAMPLE_KEY });
		expect(right.status).toBe(hasReachedSignIn ? 200 : wrong.status);
		expect(await count('sessions')).toBe(hasReachedSignIn ? 1 : 0);
	});
});
