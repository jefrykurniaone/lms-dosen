import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_FAILED_ATTEMPTS } from '#lib/server/login-attempts.ts';
import {
	createAccount,
	createSampleSection,
	enroll,
	everyStoredValue,
	OTHER_KEY,
	SAMPLE_KEY,
	send,
	signIn,
	type TestAccount
} from '../../../test/setup.ts';

const STUDENT_NUMBER = '00012345';
const NEW_KEY = 'c'.repeat(64);
const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const RESET = { passwordKey: NEW_KEY };
const REFUSE_DELETE = `create trigger refuse_delete before delete on sessions begin select raise(abort, 'refused'); end`;

let lecturer: TestAccount;
let student: TestAccount;
let sectionId: string;
let enrollmentId: string;

async function enrollmentOf(section: string, studentId: string): Promise<string> {
	const found = await env.DB.prepare(
		'select id from enrollments where section_id = ? and student_id = ?'
	)
		.bind(section, studentId)
		.first<string>('id');
	return String(found);
}

async function enrolled(section: string, studentId: string): Promise<string> {
	await enroll(section, studentId);
	return enrollmentOf(section, studentId);
}

type Attempt = {
	section?: string;
	id?: string;
	body?: unknown;
	headers?: Record<string, string>;
};

function reset({
	section = sectionId,
	id = enrollmentId,
	body = RESET,
	headers = {}
}: Attempt = {}) {
	const path = `/api/sections/${section}/enrollments/${id}/password-resets`;
	return send('POST', path, body, { cookie: lecturer.cookie, ...headers });
}

async function expectRefusal(attempt: Attempt, status: number, code: string) {
	const before = await everyStoredValue();
	const response = await reset(attempt);
	expect(response.status).toBe(status);
	expect(await response.json()).toMatchObject({ error: { code } });
	expect(await everyStoredValue()).toBe(before);
}

function cookieOf(response: Response): string {
	const cookies = response.headers.getSetCookie();
	return cookies.map((cookie) => cookie.split(';')[0]).join('; ');
}

async function signedInAs(cookie: string): Promise<unknown> {
	const response = await send('GET', '/api/auth/get-session', undefined, { cookie });
	return (await response.json<{ user: unknown }>()).user;
}

function lockState() {
	return env.DB.prepare(
		'select failed_login_attempts, locked_until, must_change_password from users where id = ?'
	)
		.bind(student.id)
		.first();
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount(STUDENT_NUMBER, 'student');
	sectionId = await createSampleSection(lecturer);
	enrollmentId = await enrolled(sectionId, student.id);
});

afterEach(() => vi.restoreAllMocks());

describe('POST /api/sections/:sectionId/enrollments/:enrollmentId/password-resets', () => {
	it('refuses the old password and accepts the new one', async () => {
		const response = await reset();

		expect(response.status).toBe(204);
		expect(await response.text()).toBe('');
		expect((await signIn(SAMPLE_KEY, STUDENT_NUMBER)).status).toBe(401);
		expect((await signIn(NEW_KEY, STUDENT_NUMBER)).status).toBe(200);
		expect(await everyStoredValue()).not.toContain(NEW_KEY);
	});

	it('ends every session of this student and no other', async () => {
		const otherDevice = cookieOf(await signIn(SAMPLE_KEY, STUDENT_NUMBER));
		const classmate = await createAccount('00012346', 'student');

		await reset();

		expect(await signedInAs(student.cookie)).toBeNull();
		expect(await signedInAs(otherDevice)).toBeNull();
		expect(await signedInAs(classmate.cookie)).not.toBeNull();
		expect(await signedInAs(lecturer.cookie)).not.toBeNull();
		expect((await signIn(SAMPLE_KEY, '00012346')).status).toBe(200);
	});

	it('unlocks a locked account', async () => {
		for (let attempt = 1; attempt <= MAX_FAILED_ATTEMPTS; attempt += 1) {
			await signIn(OTHER_KEY, STUDENT_NUMBER);
		}
		expect((await signIn(SAMPLE_KEY, STUDENT_NUMBER)).status).toBe(401);

		await reset();

		expect(await lockState()).toMatchObject({ failed_login_attempts: 0, locked_until: null });
		expect((await signIn(NEW_KEY, STUDENT_NUMBER)).status).toBe(200);
	});

	it('makes the student change the new password at the next sign-in', async () => {
		await reset();

		const response = await signIn(NEW_KEY, STUDENT_NUMBER);
		expect(await response.json()).toMatchObject({ user: { mustChangePassword: true } });
		const sections = await send('GET', '/api/sections', undefined, {
			cookie: cookieOf(response)
		});
		expect(await sections.json()).toMatchObject({ error: { code: 'password_change_required' } });
	});

	it('may be sent again with the same key', async () => {
		await reset();

		expect((await reset()).status).toBe(204);
		expect((await signIn(NEW_KEY, STUDENT_NUMBER)).status).toBe(200);
	});

	it('changes nothing when the sessions cannot be ended', async () => {
		const before = await everyStoredValue();
		await env.DB.prepare(REFUSE_DELETE).run();
		const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

		const response = await reset();

		expect(response.status).toBe(500);
		expect(await everyStoredValue()).toBe(before);
		expect(log).toHaveBeenCalledOnce();
	});
});

describe('a password reset that must be refused', () => {
	it('answers 404 for a lecturer account, even one with an enrollment', async () => {
		const own = await enrolled(sectionId, lecturer.id);
		const other = await createAccount('dosen.dua', 'lecturer');
		const colleague = await enrolled(sectionId, other.id);

		await expectRefusal({ id: own }, 404, 'enrollment_not_found');
		await expectRefusal({ id: colleague }, 404, 'enrollment_not_found');
		await expectRefusal({ id: lecturer.id }, 404, 'enrollment_not_found');
	});

	it('answers 404 for a student outside this section', async () => {
		const outsider = await createAccount('00012346', 'student');
		const ownElsewhere = await enrolled(await createSampleSection(lecturer, '1B'), outsider.id);

		await expectRefusal({ id: ownElsewhere }, 404, 'enrollment_not_found');
		await expectRefusal({ id: MISSING_ID }, 404, 'enrollment_not_found');
		await expectRefusal({ id: outsider.id }, 404, 'enrollment_not_found');
	});

	it('answers 404 for the section of another lecturer', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const otherSectionId = await createSampleSection(other);
		const theirs = await createAccount('00012346', 'student');
		const theirEnrollment = await enrolled(otherSectionId, theirs.id);
		const attempt = { section: otherSectionId, id: theirEnrollment };

		await expectRefusal(attempt, 404, 'section_not_found');
		await expectRefusal({ id: theirEnrollment }, 404, 'enrollment_not_found');
	});

	it('answers 404 for a removed enrollment', async () => {
		await env.DB.prepare(`update enrollments set status = 'removed'`).run();

		await expectRefusal({}, 404, 'enrollment_not_found');
	});

	it('answers 403 to an enrolled student', async () => {
		const classmate = await createAccount('00012346', 'student');
		await enroll(sectionId, classmate.id);

		await expectRefusal({ headers: { cookie: classmate.cookie } }, 403, 'forbidden');
	});

	it('answers 404 to a student of another section of the same lecturer', async () => {
		const outsider = await createAccount('00012346', 'student');
		await enroll(await createSampleSection(lecturer, '1B'), outsider.id);

		await expectRefusal({ headers: { cookie: outsider.cookie } }, 404, 'section_not_found');
	});

	it('answers 404 to a student removed from this section', async () => {
		const removed = await createAccount('00012346', 'student');
		await enroll(sectionId, removed.id, 'removed');

		await expectRefusal({ headers: { cookie: removed.cookie } }, 404, 'section_not_found');
	});

	it.each([
		['without a session', { cookie: '' }, 401, 'unauthenticated'],
		['from another site', { origin: 'https://other.example' }, 403, 'cross_site_request']
	])('is refused %s', async (_case, headers, status, code) => {
		await expectRefusal({ headers }, status, code);
	});

	it.each([[{}], [null], [{ passwordKey: 'Kopi-Tubruk-2026' }]])(
		'answers 422 for the body %j',
		async (body) => {
			await expectRefusal({ body }, 422, 'validation_failed');
		}
	);
});
