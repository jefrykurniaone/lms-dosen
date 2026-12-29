import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createAccount,
	createSampleSection,
	enroll,
	issueLink,
	OTHER_KEY,
	SAMPLE_KEY,
	send,
	signIn,
	type TestAccount
} from '../../../test/setup.ts';

type Gate = { hasArrived: boolean; isOpen: boolean };
type Run = () => Promise<unknown>;

const LECTURER_NAME = 'dosen.satu';
const STUDENT_NUMBER = '00012345';
const CLASSMATE_NUMBER = '00012346';
const CHANGED_KEY = 'c'.repeat(64);
const REPLACED_KEY = 'd'.repeat(64);
const SESSION_INSERT = /^insert into "sessions"/i;
const POLL_MS = 1;
const ARRIVAL_TIMEOUT_MS = 4000;

const gates: Gate[] = [];
const requests: Promise<Response>[] = [];
const REPLACEMENTS = [
	{
		name: 'a password change',
		username: STUDENT_NUMBER,
		account: () => student,
		replace: () => change(student.cookie),
		replacedBy: CHANGED_KEY,
		sessionsLeft: 1
	},
	{
		name: 'a reset',
		username: STUDENT_NUMBER,
		account: () => student,
		replace: reset,
		replacedBy: REPLACED_KEY,
		sessionsLeft: 0
	},
	{
		name: 'a redeemed setup link',
		username: LECTURER_NAME,
		account: () => lecturer,
		replace: redeem,
		replacedBy: REPLACED_KEY,
		sessionsLeft: 0
	}
];

let lecturer: TestAccount;
let student: TestAccount;
let classmate: TestAccount;
let resetAddress: string;
let setupToken: string;

function createGate(): Gate {
	const gate = { hasArrived: false, isOpen: false };
	gates.push(gate);
	return gate;
}

async function pass(gate: Gate): Promise<void> {
	gate.hasArrived = true;
	while (!gate.isOpen) await scheduler.wait(POLL_MS);
}

function holdPasswordWrite(): Gate {
	const gate = createGate();
	const batch = env.DB.batch.bind(env.DB);
	vi.spyOn(env.DB, 'batch').mockImplementationOnce(async (statements) => {
		await pass(gate);
		return batch(statements);
	});
	return gate;
}

function wrapRun(statement: D1PreparedStatement, wrap: (run: Run) => Promise<unknown>) {
	return new Proxy(statement, {
		get(target, property) {
			if (property === 'bind') {
				return (...values: unknown[]) => wrapRun(target.bind(...values), wrap);
			}
			const method = Reflect.get(target, property) as (...values: unknown[]) => Promise<unknown>;
			return (...values: unknown[]) => wrap(() => method.apply(target, values));
		}
	});
}

function holdSessionInsert(moment: 'before' | 'after'): Gate {
	const gate = createGate();
	const prepare = env.DB.prepare.bind(env.DB);
	let isArmed = true;
	vi.spyOn(env.DB, 'prepare').mockImplementation((query) => {
		const statement = prepare(query);
		if (!isArmed || !SESSION_INSERT.test(query)) return statement;
		isArmed = false;
		return wrapRun(statement, async (run) => {
			if (moment === 'before') await pass(gate);
			const stored = await run();
			if (moment === 'after') await pass(gate);
			return stored;
		});
	});
	return gate;
}

async function whileHeld(
	gate: Gate,
	request: Promise<Response>,
	replace: () => Promise<Response>
): Promise<Response> {
	requests.push(request);
	await vi.waitUntil(() => gate.hasArrived, { interval: POLL_MS, timeout: ARRIVAL_TIMEOUT_MS });
	expect((await replace()).ok).toBe(true);
	gate.isOpen = true;
	return request;
}

function change(cookie: string, currentPasswordKey = SAMPLE_KEY, passwordKey = CHANGED_KEY) {
	return send('POST', '/api/password-changes', { currentPasswordKey, passwordKey }, { cookie });
}

function reset() {
	return send('POST', resetAddress, { passwordKey: REPLACED_KEY }, { cookie: lecturer.cookie });
}

function redeem() {
	const body = { token: setupToken, username: LECTURER_NAME, passwordKey: REPLACED_KEY };
	return send('POST', '/api/setup-link-redemptions', body);
}

function cookieOf(response: Response): string {
	const cookies = response.headers.getSetCookie();
	return cookies.map((cookie) => cookie.split(';')[0]).join('; ');
}

async function signedInAs(cookie: string): Promise<unknown> {
	const response = await send('GET', '/api/auth/get-session', undefined, { cookie });
	return (await response.json<{ user: unknown }>()).user;
}

async function answerOf(response: Response) {
	return {
		status: response.status,
		body: await response.json(),
		headers: [...response.headers.keys()].toSorted()
	};
}

function stateOf({ id }: TestAccount) {
	return env.DB.prepare(
		'select must_change_password as flag, failed_login_attempts as failed, locked_until as lockedUntil, (select count(*) from sessions where user_id = users.id) as sessions from users where id = ?'
	)
		.bind(id)
		.first();
}

async function expectPassword(username: string, valid: string, ...refused: string[]) {
	for (const key of refused) expect((await signIn(key, username)).status).toBe(401);
	expect((await signIn(valid, username)).status).toBe(200);
}

async function expectRefusedLike(wrong: Response, response: Response, status: number) {
	expect(response.status).toBe(status);
	expect(response.headers.getSetCookie()).toEqual([]);
	expect(await answerOf(response)).toEqual(await answerOf(wrong));
}

async function expectWrongCurrentPassword(response: Response) {
	await expectRefusedLike(await change(classmate.cookie, OTHER_KEY), response, 422);
}

async function expectWrongCredentials(response: Response) {
	await expectRefusedLike(await signIn(OTHER_KEY, CLASSMATE_NUMBER), response, 401);
}

beforeEach(async () => {
	const { id } = await createAccount(LECTURER_NAME, 'lecturer');
	setupToken = await issueLink(LECTURER_NAME);
	lecturer = { id, cookie: cookieOf(await signIn(SAMPLE_KEY, LECTURER_NAME)) };
	student = await createAccount(STUDENT_NUMBER, 'student');
	classmate = await createAccount(CLASSMATE_NUMBER, 'student');
	const sectionId = await createSampleSection(lecturer);
	await enroll(sectionId, student.id);
	const enrollmentId = await env.DB.prepare('select id from enrollments').first<string>('id');
	resetAddress = `/api/sections/${sectionId}/enrollments/${enrollmentId}/password-resets`;
});

afterEach(async () => {
	for (const gate of gates.splice(0)) gate.isOpen = true;
	await Promise.allSettled(requests.splice(0));
	vi.restoreAllMocks();
});

describe('a password change that has checked the current password', () => {
	it('leaves a reset in force that was stored before the change', async () => {
		const gate = holdPasswordWrite();

		const response = await whileHeld(gate, change(student.cookie), reset);

		await expectWrongCurrentPassword(response);
		expect(await stateOf(student)).toEqual({ flag: 1, failed: 0, lockedUntil: null, sessions: 0 });
		await expectPassword(STUDENT_NUMBER, REPLACED_KEY, SAMPLE_KEY, CHANGED_KEY);
	});

	it.each([
		['another', REPLACED_KEY],
		['the same', CHANGED_KEY]
	])('is refused once a change to %s password was stored', async (_case, firstKey) => {
		const gate = holdPasswordWrite();
		let first: Response | undefined;

		const second = await whileHeld(gate, change(student.cookie), async () => {
			first = await change(student.cookie, SAMPLE_KEY, firstKey);
			return first;
		});

		await expectWrongCurrentPassword(second);
		expect(await stateOf(student)).toMatchObject({ sessions: 1 });
		expect(await signedInAs(cookieOf(first!))).toMatchObject({ id: student.id });
		await expectPassword(STUDENT_NUMBER, firstKey, SAMPLE_KEY);
	});

	it('leaves a redeemed setup link in force', async () => {
		const gate = holdPasswordWrite();

		const response = await whileHeld(gate, change(lecturer.cookie), redeem);

		await expectWrongCurrentPassword(response);
		expect(await stateOf(lecturer)).toMatchObject({ failed: 0, sessions: 0 });
		await expectPassword(LECTURER_NAME, REPLACED_KEY, SAMPLE_KEY, CHANGED_KEY);
	});
});

describe('a password change that has stored its password but not its session', () => {
	it('opens no session after a reset', async () => {
		const gate = holdSessionInsert('before');

		const response = await whileHeld(gate, change(student.cookie), reset);

		await expectWrongCurrentPassword(response);
		expect(await stateOf(student)).toEqual({ flag: 1, failed: 0, lockedUntil: null, sessions: 0 });
		await expectPassword(STUDENT_NUMBER, REPLACED_KEY, SAMPLE_KEY, CHANGED_KEY);
	});

	it('ends only its own session after a later change', async () => {
		const gate = holdSessionInsert('before');
		let later: Response | undefined;

		const response = await whileHeld(gate, change(student.cookie), async () => {
			const cookie = cookieOf(await signIn(CHANGED_KEY, STUDENT_NUMBER));
			later = await change(cookie, CHANGED_KEY, REPLACED_KEY);
			return later;
		});

		await expectWrongCurrentPassword(response);
		expect(await stateOf(student)).toMatchObject({ sessions: 1 });
		expect(await signedInAs(cookieOf(later!))).toMatchObject({ id: student.id });
	});
});

describe('a sign-in that has checked a password', () => {
	it.each(REPLACEMENTS)('opens no session after $name', async (replacement) => {
		const { username, account, replace, replacedBy, sessionsLeft } = replacement;
		const gate = holdSessionInsert('before');

		const response = await whileHeld(gate, signIn(SAMPLE_KEY, username), replace);

		await expectWrongCredentials(response);
		expect(await stateOf(account())).toMatchObject({ failed: 0, sessions: sessionsLeft });
		await expectPassword(username, replacedBy, SAMPLE_KEY);
	});

	it.each(REPLACEMENTS)('loses the session it stored just before $name', async (replacement) => {
		const { username, account, replace, sessionsLeft } = replacement;
		const gate = holdSessionInsert('after');

		const response = await whileHeld(gate, signIn(SAMPLE_KEY, username), replace);

		expect(await signedInAs(cookieOf(response))).toBeNull();
		expect(await stateOf(account())).toMatchObject({ sessions: sessionsLeft });
	});

	it('stays signed in when another account with the same password changes it', async () => {
		const gate = holdSessionInsert('before');

		const response = await whileHeld(gate, signIn(SAMPLE_KEY, STUDENT_NUMBER), () =>
			change(classmate.cookie)
		);

		expect(response.status).toBe(200);
		expect(await signedInAs(cookieOf(response))).toMatchObject({ id: student.id });
	});
});
