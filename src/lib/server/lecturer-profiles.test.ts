import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
	createAccount,
	OTHER_KEY,
	SAMPLE_KEY,
	send,
	signIn,
	type TestAccount
} from '../../../test/setup.ts';

type Profile = { user: { titlePrefix: string | null; titleSuffix: string | null } };

const PROFILE = '/api/lecturer-profiles/mine';
const SESSION = '/api/auth/get-session';
const USERNAME = 'dosen.satu';
const NONE = { titlePrefix: null, titleSuffix: null };
const TITLES = { titlePrefix: 'Dr.', titleSuffix: 'M.Hum.' };
const LONGEST = 'a'.repeat(50);
const TOO_LONG = 'a'.repeat(51);
const MIGRATION = '0004_';

let lecturer: TestAccount;

function save(body: unknown, { cookie }: TestAccount = lecturer, headers = {}) {
	return send('PUT', PROFILE, body, { cookie, ...headers });
}

async function sessionUser({ cookie }: TestAccount) {
	const response = await send('GET', SESSION, undefined, { cookie });
	return (await response.json<Profile>()).user;
}

async function signedInUser(passwordKey = SAMPLE_KEY, username = USERNAME) {
	return (await (await signIn(passwordKey, username)).json<Profile>()).user;
}

function storedRow(id: string) {
	return env.DB.prepare(
		'select name, username, role, title_prefix as titlePrefix, title_suffix as titleSuffix from users where id = ?'
	)
		.bind(id)
		.first();
}

function changePassword({ cookie }: TestAccount) {
	const body = { currentPasswordKey: SAMPLE_KEY, passwordKey: OTHER_KEY };
	return send('POST', '/api/password-changes', body, { cookie });
}

async function expectRefused(response: Response, status: number, code: string) {
	expect(response.status).toBe(status);
	expect(await response.json()).toMatchObject({ error: { code } });
}

beforeEach(async () => {
	lecturer = await createAccount(USERNAME, 'lecturer');
});

describe('PUT /api/lecturer-profiles/mine', () => {
	it('saves both titles and answers the user with them', async () => {
		const response = await save(TITLES);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			user: {
				id: lecturer.id,
				username: USERNAME,
				name: `Nama ${USERNAME}`,
				...TITLES,
				role: 'lecturer',
				mustChangePassword: false
			}
		});
	});

	it('gives the same titles at the session check, the next sign-in and a password change', async () => {
		await save(TITLES);

		expect(await sessionUser(lecturer)).toMatchObject(TITLES);
		await send('POST', '/api/auth/sign-out', {}, { cookie: lecturer.cookie });
		expect(await signedInUser()).toMatchObject(TITLES);

		const cookies = (await signIn(SAMPLE_KEY, USERNAME)).headers.getSetCookie();
		const cookie = cookies.map((line) => line.split(';')[0]).join('; ');
		const changed = await changePassword({ id: lecturer.id, cookie });
		expect(await changed.json()).toMatchObject({ user: TITLES });
	});

	it('removes the titles again when both are emptied', async () => {
		await save(TITLES);

		const response = await save({ titlePrefix: null, titleSuffix: '  ' });

		expect(await response.json()).toMatchObject({ user: NONE });
		expect(await storedRow(lecturer.id)).toMatchObject({ name: `Nama ${USERNAME}`, ...NONE });
		expect(await sessionUser(lecturer)).toMatchObject(NONE);
	});

	it('tidies the text before it is stored', async () => {
		await save({ titlePrefix: ' Dr.\u0007  Hc. ', titleSuffix: ', M.Hum. ' });

		expect(await storedRow(lecturer.id)).toMatchObject({
			titlePrefix: 'Dr. Hc.',
			titleSuffix: 'M.Hum.'
		});
	});

	it('accepts 50 characters, counted after tidying', async () => {
		const response = await save({ titlePrefix: ` ${LONGEST} `, titleSuffix: `, ${LONGEST}` });

		expect(response.status).toBe(200);
		expect(await storedRow(lecturer.id)).toMatchObject({
			titlePrefix: LONGEST,
			titleSuffix: LONGEST
		});
	});

	it.each([
		[{ titlePrefix: TOO_LONG, titleSuffix: null }, [['titlePrefix', 'too_long']]],
		[{ titlePrefix: 'Dr.', titleSuffix: TOO_LONG }, [['titleSuffix', 'too_long']]],
		[{ titlePrefix: 'Dr.' }, [['titleSuffix', 'invalid']]],
		[
			{ titlePrefix: 7, titleSuffix: ['M.Hum.'] },
			[
				['titlePrefix', 'invalid'],
				['titleSuffix', 'invalid']
			]
		],
		[
			null,
			[
				['titlePrefix', 'invalid'],
				['titleSuffix', 'invalid']
			]
		]
	])('refuses %j with 422 and stores nothing', async (body, problems) => {
		const response = await save(body);

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			error: {
				code: 'validation_failed',
				fields: problems.map(([field, code]) => ({ field, code }))
			}
		});
		expect(await storedRow(lecturer.id)).toMatchObject(NONE);
	});

	it('changes neither the name, the username nor the role', async () => {
		const before = await storedRow(lecturer.id);

		await save({ ...TITLES, name: 'Orang Lain', username: 'orang.lain', role: 'student' });

		expect(await storedRow(lecturer.id)).toEqual({ ...before, ...TITLES });
	});

	it('answers 403 to a student and 401 to a visitor, and changes no one else', async () => {
		const student = await createAccount('0100001', 'student');
		const other = await createAccount('dosen.dua', 'lecturer');

		await expectRefused(await save(TITLES, student), 403, 'forbidden');
		await expectRefused(await save(TITLES, { id: '', cookie: '' }), 401, 'unauthenticated');
		await save(TITLES);

		expect(await storedRow(student.id)).toMatchObject(NONE);
		expect(await storedRow(other.id)).toMatchObject(NONE);
	});

	it('refuses a request from another site', async () => {
		const response = await save(TITLES, lecturer, { origin: 'https://other.example' });

		await expectRefused(response, 403, 'cross_site_request');
		expect(await storedRow(lecturer.id)).toMatchObject(NONE);
	});

	it('is closed while the password must be changed', async () => {
		await env.DB.prepare('update users set must_change_password = 1 where id = ?')
			.bind(lecturer.id)
			.run();

		await expectRefused(await save(TITLES), 403, 'password_change_required');
		expect(await storedRow(lecturer.id)).toMatchObject(NONE);
	});
});

describe('the titles of a student account', () => {
	it('are null in every answer, even when the row holds some', async () => {
		const student = await createAccount('0100001', 'student');
		await env.DB.prepare('update users set title_prefix = ?, title_suffix = ? where id = ?')
			.bind(TITLES.titlePrefix, TITLES.titleSuffix, student.id)
			.run();

		expect(await sessionUser(student)).toMatchObject(NONE);
		expect(await signedInUser(SAMPLE_KEY, '0100001')).toMatchObject(NONE);
		expect(await (await changePassword(student)).json()).toMatchObject({ user: NONE });
	});
});

describe('the migration that adds the titles', () => {
	it('keeps the rows that are already there, with no titles', async () => {
		const added = env.TEST_MIGRATIONS.findIndex(({ name }) => name.startsWith(MIGRATION));
		await reset();
		await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.slice(0, added));
		await env.DB.prepare(
			`insert into users (id, name, email, username, role, created_at, updated_at) values ('lama', 'Dosen Lama', 'lama@accounts.invalid', 'dosen.lama', 'lecturer', 1, 1)`
		).run();

		await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

		expect(added).toBeGreaterThan(0);
		expect(await storedRow('lama')).toEqual({
			name: 'Dosen Lama',
			username: 'dosen.lama',
			role: 'lecturer',
			...NONE
		});
	});
});
