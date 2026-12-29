import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_FAILED_ATTEMPTS } from '#lib/server/login-attempts.ts';
import {
	count,
	createAccount,
	OTHER_KEY,
	SAMPLE_KEY,
	send,
	signIn,
	type TestAccount
} from '../../../test/setup.ts';

const STUDENT_NUMBER = '00012345';
const ADDRESS = '/api/password-changes';
const NEW_KEY = 'c'.repeat(64);
const CHANGE = { currentPasswordKey: SAMPLE_KEY, passwordKey: NEW_KEY };
const REFUSE_DELETE = `create trigger refuse_delete before delete on sessions begin select raise(abort, 'refused'); end`;

let student: TestAccount;

function cookieOf(response: Response): string {
	const cookies = response.headers.getSetCookie();
	return cookies.map((cookie) => cookie.split(';')[0]).join('; ');
}

function change(body: unknown, headers: Record<string, string> = {}) {
	return send('POST', ADDRESS, body, { cookie: student.cookie, ...headers });
}

async function signedInAs(cookie: string): Promise<unknown> {
	const response = await send('GET', '/api/auth/get-session', undefined, { cookie });
	return (await response.json<{ user: unknown }>()).user;
}

function account() {
	return env.DB.prepare(
		'select must_change_password, failed_login_attempts, password from users join accounts on accounts.user_id = users.id'
	).first();
}

async function everythingAbout({ id }: TestAccount) {
	const rows = await env.DB.batch([
		env.DB.prepare('select * from users where id = ?').bind(id),
		env.DB.prepare('select * from accounts where user_id = ?').bind(id),
		env.DB.prepare('select * from sessions where user_id = ?').bind(id)
	]);
	return rows.map(({ results }) => results);
}

beforeEach(async () => {
	student = await createAccount(STUDENT_NUMBER, 'student');
	await env.DB.prepare('update users set must_change_password = 1').run();
});

afterEach(() => vi.restoreAllMocks());

describe('POST /api/password-changes', () => {
	it('replaces the password, ends every other session and keeps this one signed in', async () => {
		const otherDevice = cookieOf(await signIn(SAMPLE_KEY, STUDENT_NUMBER));

		const response = await change(CHANGE);

		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(await response.json()).toMatchObject({
			user: { username: STUDENT_NUMBER, mustChangePassword: false }
		});
		expect(await count('sessions')).toBe(1);
		expect(await signedInAs(otherDevice)).toBeNull();
		expect(await signedInAs(student.cookie)).toBeNull();
		expect(await signedInAs(cookieOf(response))).toMatchObject({ mustChangePassword: false });
		expect((await signIn(SAMPLE_KEY, STUDENT_NUMBER)).status).toBe(401);
		expect((await signIn(NEW_KEY, STUDENT_NUMBER)).status).toBe(200);
	});

	it('changes nothing about any other account', async () => {
		const classmate = await createAccount('00012346', 'student');
		const lecturer = await createAccount('dosen.satu', 'lecturer');
		await env.DB.prepare(
			'update users set must_change_password = 1, failed_login_attempts = 3, locked_until = 4000000000000 where id <> ?'
		)
			.bind(student.id)
			.run();
		const others = () => Promise.all([classmate, lecturer].map(everythingAbout));
		const before = await others();
		expect(before.flat().map((rows) => rows.length)).toEqual([1, 1, 1, 1, 1, 1]);

		expect((await change(CHANGE)).status).toBe(200);

		expect(await others()).toEqual(before);
		expect(await signedInAs(classmate.cookie)).toMatchObject({ mustChangePassword: true });
		expect(await signedInAs(lecturer.cookie)).toMatchObject({ mustChangePassword: true });
	});

	it('works again later, for an account without the flag', async () => {
		const cookie = cookieOf(await change(CHANGE));

		const response = await change(
			{ currentPasswordKey: NEW_KEY, passwordKey: OTHER_KEY },
			{ cookie }
		);

		expect(response.status).toBe(200);
		expect((await signIn(OTHER_KEY, STUDENT_NUMBER)).status).toBe(200);
	});

	it('locks the account after 5 wrong current passwords, as signing in does', async () => {
		const wrong = { currentPasswordKey: OTHER_KEY, passwordKey: NEW_KEY };
		const before = await account();

		for (let attempt = 1; attempt <= MAX_FAILED_ATTEMPTS; attempt += 1) {
			const response = await change(wrong);
			expect(response.status).toBe(422);
			expect(await response.json()).toMatchObject({
				error: { code: 'current_password_incorrect' }
			});
		}

		expect((await change(CHANGE)).status).toBe(422);
		expect((await signIn(SAMPLE_KEY, STUDENT_NUMBER)).status).toBe(401);
		expect(await account()).toMatchObject({
			must_change_password: 1,
			password: before!.password
		});
		expect(await count('sessions')).toBe(1);
	});

	it('refuses the old password as the new one without counting an attempt', async () => {
		const response = await change({ currentPasswordKey: OTHER_KEY, passwordKey: OTHER_KEY });

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			error: {
				code: 'password_unchanged',
				fields: [{ field: 'passwordKey', code: 'unchanged' }]
			}
		});
		expect(await account()).toMatchObject({ failed_login_attempts: 0 });
	});

	it.each([
		[{}, ['currentPasswordKey', 'passwordKey']],
		[null, ['currentPasswordKey', 'passwordKey']],
		[{ currentPasswordKey: SAMPLE_KEY, passwordKey: 'Kopi-Tubruk-2026' }, ['passwordKey']],
		[{ currentPasswordKey: 'Kopi-Tubruk-2026', passwordKey: NEW_KEY }, ['currentPasswordKey']]
	])('answers 422 for the body %j without counting an attempt', async (body, fields) => {
		const response = await change(body);

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			error: { fields: fields.map((field) => ({ field, code: 'invalid' })) }
		});
		expect(await account()).toMatchObject({ failed_login_attempts: 0 });
	});

	it.each([
		['without a session', { cookie: '' }, 401, 'unauthenticated'],
		['from another site', { origin: 'https://other.example' }, 403, 'cross_site_request']
	])('changes nothing %s', async (_case, headers, status, code) => {
		const before = await account();

		const response = await change(CHANGE, headers);

		expect(response.status).toBe(status);
		expect(await response.json()).toMatchObject({ error: { code } });
		expect(await account()).toEqual(before);
		expect(await count('sessions')).toBe(1);
	});

	it('leaves the password and the flag when the sessions cannot be ended', async () => {
		const before = await account();
		await env.DB.prepare(REFUSE_DELETE).run();
		const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

		const response = await change(CHANGE);

		expect(response.status).toBe(500);
		expect(response.headers.getSetCookie()).toEqual([]);
		expect(await account()).toEqual(before);
		expect(log).toHaveBeenCalledOnce();
	});
});
