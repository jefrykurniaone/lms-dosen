import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashPasswordKey } from '#lib/server/password-hash.ts';
import {
	hashSetupToken,
	internalEmail,
	isSetupToken,
	newSetupToken,
	SETUP_LINK_TTL_MS
} from '#lib/server/setup-links.ts';
import {
	count,
	everyStoredValue,
	issueLink,
	OTHER_KEY,
	SAMPLE_KEY,
	SAMPLE_NAME,
	SAMPLE_USERNAME,
	send,
	signIn
} from '../../../test/setup.ts';

const USERNAME = SAMPLE_USERNAME;
const NAME = SAMPLE_NAME;
const FIRST_KEY = SAMPLE_KEY;
const SECOND_KEY = OTHER_KEY;
const REDEMPTIONS = '/api/setup-link-redemptions';
const ISSUED_AT = new Date('2026-03-02T01:00:00.000Z');
const INVALID_LINK = {
	error: {
		code: 'setup_link_invalid',
		message: 'Setup link is unknown, expired or already used',
		status: 404,
		fields: []
	}
};

function redeem(token: string, passwordKey = FIRST_KEY, username = USERNAME) {
	return send('POST', REDEMPTIONS, { token, username, passwordKey });
}

function at(now: Date) {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(now);
}

afterEach(() => {
	vi.useRealTimers();
});

describe('a setup link', () => {
	it('is a random token of 64 hex characters, valid for one hour', () => {
		expect(SETUP_LINK_TTL_MS).toBe(60 * 60 * 1000);
		expect(isSetupToken(newSetupToken())).toBe(true);
		expect(newSetupToken()).not.toBe(newSetupToken());
	});

	it('is stored as its hash, never as the token', async () => {
		const token = await issueLink(USERNAME, ISSUED_AT);

		const stored = await everyStoredValue();
		expect(stored).not.toContain(token);
		expect(stored).toContain(await hashSetupToken(token));
	});

	it('creates a lecturer with an internal address and no password yet', async () => {
		await issueLink(USERNAME, ISSUED_AT);

		const user = await env.DB.prepare('select * from users').first<Record<string, unknown>>();
		expect(user).toMatchObject({
			username: USERNAME,
			name: NAME,
			role: 'lecturer',
			email: internalEmail(String(user?.id)),
			must_change_password: 0,
			failed_login_attempts: 0,
			created_at: ISSUED_AT.getTime()
		});
		expect(String(user?.email)).toMatch(/@accounts\.invalid$/);
		expect(await count('accounts')).toBe(0);
	});

	it('refuses a username that belongs to a student, and changes nothing', async () => {
		await env.DB.exec(
			`insert into users (id, name, email, username, role, created_at, updated_at) values ('student-1', 'Mahasiswa Contoh', 'student-1@accounts.invalid', '0012345678', 'student', 1, 1)`
		);

		await expect(issueLink('0012345678')).rejects.toThrow();
		expect(await count('setup_links')).toBe(0);
		expect(await count('users')).toBe(1);
	});
});

describe('POST /api/setup-link-redemptions', () => {
	it('sets the password so that the lecturer can sign in', async () => {
		at(ISSUED_AT);
		const token = await issueLink();

		const response = await redeem(token);

		expect(response.status).toBe(201);
		expect(await response.json()).toEqual({ username: USERNAME });
		expect((await signIn(FIRST_KEY)).status).toBe(200);
	});

	it('stores the HMAC of the key, not the key', async () => {
		at(ISSUED_AT);
		await redeem(await issueLink());

		const stored = await env.DB.prepare('select password from accounts').first('password');
		expect(stored).toBe(await hashPasswordKey(env.SERVER_SECRET, FIRST_KEY));
		expect(await everyStoredValue()).not.toContain(FIRST_KEY);
	});

	it('rejects the second use of the same link', async () => {
		at(ISSUED_AT);
		const token = await issueLink();
		await redeem(token);

		const again = await redeem(token, SECOND_KEY);

		expect(again.status).toBe(404);
		expect(await again.json()).toEqual(INVALID_LINK);
		expect((await signIn(SECOND_KEY)).status).toBe(401);
		expect((await signIn(FIRST_KEY)).status).toBe(200);
	});

	it('lets one of two concurrent redemptions win', async () => {
		at(ISSUED_AT);
		const token = await issueLink();

		const responses = await Promise.all([redeem(token, FIRST_KEY), redeem(token, SECOND_KEY)]);

		const statuses = responses.map(({ status }) => status);
		expect(statuses.toSorted()).toEqual([201, 404]);
		const winner = statuses[0] === 201 ? FIRST_KEY : SECOND_KEY;
		const loser = statuses[0] === 201 ? SECOND_KEY : FIRST_KEY;
		expect((await signIn(winner)).status).toBe(200);
		expect((await signIn(loser)).status).toBe(401);
		expect(await count('accounts')).toBe(1);
	});

	it('accepts the link until one hour has passed, then rejects it', async () => {
		const token = await issueLink(USERNAME, ISSUED_AT);
		at(new Date(ISSUED_AT.getTime() + SETUP_LINK_TTL_MS));

		const late = await redeem(token);

		expect(late.status).toBe(404);
		expect(await late.json()).toEqual(INVALID_LINK);
		expect(await count('accounts')).toBe(0);

		at(new Date(ISSUED_AT.getTime() + SETUP_LINK_TTL_MS - 1));
		expect((await redeem(token)).status).toBe(201);
	});

	it('answers an unknown token like a used one', async () => {
		at(ISSUED_AT);
		await issueLink();

		const response = await redeem(newSetupToken());

		expect(response.status).toBe(404);
		expect(await response.json()).toEqual(INVALID_LINK);
	});

	it('rejects another username without using up the link', async () => {
		at(ISSUED_AT);
		const token = await issueLink();

		const response = await redeem(token, FIRST_KEY, 'dosen.lain');

		expect(response.status).toBe(404);
		expect(await count('accounts')).toBe(0);
		expect((await redeem(token)).status).toBe(201);
	});

	it('accepts the username however it is typed', async () => {
		at(ISSUED_AT);

		expect((await redeem(await issueLink(), FIRST_KEY, '  Dosen.Contoh ')).status).toBe(201);
	});

	it('cancels the earlier link when a new one is issued', async () => {
		at(ISSUED_AT);
		const earlier = await issueLink();
		const latest = await issueLink();

		expect((await redeem(earlier)).status).toBe(404);
		expect((await redeem(latest)).status).toBe(201);
		expect(await count('users')).toBe(1);
	});

	it.each([
		[{}, ['token', 'username', 'passwordKey']],
		[null, ['token', 'username', 'passwordKey']],
		[{ token: 'short', username: USERNAME, passwordKey: FIRST_KEY }, ['token']],
		[{ token: 'c'.repeat(64), username: 'x', passwordKey: FIRST_KEY }, ['username']],
		[
			{ token: 'c'.repeat(64), username: USERNAME, passwordKey: 'Kopi-Tubruk-2026' },
			['passwordKey']
		]
	])('answers 422 for the body %j', async (body, fields) => {
		const response = await send('POST', REDEMPTIONS, body);

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			error: {
				code: 'validation_failed',
				fields: fields.map((field) => ({ field, code: 'invalid' }))
			}
		});
	});

	it('refuses a request from another site', async () => {
		at(ISSUED_AT);
		const token = await issueLink();

		const response = await send(
			'POST',
			REDEMPTIONS,
			{ token, username: USERNAME, passwordKey: FIRST_KEY },
			{ origin: 'https://other.example' }
		);

		expect(response.status).toBe(403);
		expect(await count('accounts')).toBe(0);
	});
});

describe('recovering an account', () => {
	async function lockedLecturerWithSession() {
		at(ISSUED_AT);
		await redeem(await issueLink());
		const cookie = (await signIn(FIRST_KEY)).headers.getSetCookie().join('; ');
		await Promise.all(Array.from({ length: 5 }, () => signIn(SECOND_KEY)));
		return cookie;
	}

	it('revokes every session and unlocks when the link is issued', async () => {
		await lockedLecturerWithSession();
		expect(await count('sessions')).toBe(1);
		expect((await signIn(FIRST_KEY)).status).toBe(401);

		await issueLink();

		expect(await count('sessions')).toBe(0);
		expect(await count('users')).toBe(1);
		expect((await signIn(FIRST_KEY)).status).toBe(200);
	});

	it('replaces the password and revokes sessions opened before the redemption', async () => {
		await lockedLecturerWithSession();
		const token = await issueLink();
		await signIn(FIRST_KEY);
		expect(await count('sessions')).toBe(1);

		expect((await redeem(token, SECOND_KEY)).status).toBe(201);

		expect(await count('sessions')).toBe(0);
		expect(await count('accounts')).toBe(1);
		expect((await signIn(FIRST_KEY)).status).toBe(401);
		expect((await signIn(SECOND_KEY)).status).toBe(200);
	});

	it('unlocks the account when the link is redeemed', async () => {
		await lockedLecturerWithSession();
		const token = await issueLink();
		await Promise.all(Array.from({ length: 5 }, () => signIn('c'.repeat(64))));
		expect((await signIn(FIRST_KEY)).status).toBe(401);

		await redeem(token, SECOND_KEY);

		expect((await signIn(SECOND_KEY)).status).toBe(200);
	});
});
