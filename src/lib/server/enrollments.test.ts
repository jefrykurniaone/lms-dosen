import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { enrollStudents, type EnrollmentResult } from '#lib/server/enrollments.ts';
import { STUDENTS_PER_BATCH } from '#lib/student-import/send-batches.ts';
import {
	count,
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

const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const NOBODY: TestAccount = { id: '', cookie: '' };
const FIRST = student('00012345', 'Mahasiswa Contoh 1');
const SECOND = student('00012346', '=SUM(A1:A9)', OTHER_KEY);
const SIMULTANEOUS = 5;
const RACES = 8;

let lecturer: TestAccount;
let sectionId: string;
let importId: string;

function student(studentNumber: string, name: string, passwordKey: string | null = SAMPLE_KEY) {
	return { studentNumber, name, passwordKey };
}

function batchOf(students: unknown = [FIRST, SECOND], change: Record<string, unknown> = {}) {
	return { importId, batchNumber: 0, students, ...change };
}

function sendBatch(body: unknown = batchOf(), id = sectionId, { cookie } = lecturer) {
	return send('POST', `/api/sections/${id}/enrollments`, body, { cookie });
}

async function outcomesOf(response: Response): Promise<string[]> {
	expect(response.status).toBe(200);
	const { results } = await response.json<{ results: EnrollmentResult[] }>();
	return results.map(({ outcome }) => outcome);
}

async function listed(): Promise<unknown[]> {
	const path = `/api/sections/${sectionId}/enrollments`;
	const response = await send('GET', path, undefined, { cookie: lecturer.cookie });
	return (await response.json<{ enrollments: unknown[] }>()).enrollments;
}

async function rowsOf(table: string) {
	return (await env.DB.prepare(`select * from ${table} order by id`).all()).results;
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
	importId = crypto.randomUUID();
});

describe('who may use the enrollment addresses', () => {
	const REQUESTS = [
		['GET', 'enrollments', undefined],
		['POST', 'enrollments', batchOf([FIRST], { importId: MISSING_ID })],
		['POST', 'enrollment-previews', { studentNumbers: ['00012345'] }]
	] as const;

	it.each(REQUESTS)('%s %s is open to the owner alone', async (method, address, body) => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const otherSectionId = await createSampleSection(other);
		const active = await createAccount('0100001', 'student');
		const removed = await createAccount('0100002', 'student');
		const elsewhere = await createAccount('0100003', 'student');
		await enroll(sectionId, active.id);
		await enroll(sectionId, removed.id, 'removed');
		await enroll(otherSectionId, elsewhere.id);
		const before = await everyStoredValue();
		const call = ({ cookie }: TestAccount, id = sectionId, content: unknown = body) =>
			send(method, `/api/sections/${id}/${address}`, content, cookie ? { cookie } : {});

		expect((await call(NOBODY)).status).toBe(401);
		expect((await call(active)).status).toBe(403);
		for (const outsider of [other, removed, elsewhere]) {
			for (const content of [body, method === 'GET' ? undefined : { students: 'wrong' }]) {
				const closed = await call(outsider, sectionId, content);
				const missing = await call(outsider, MISSING_ID, content);
				expect([closed.status, missing.status]).toEqual([404, 404]);
				expect(await closed.text()).toBe(await missing.text());
			}
		}
		expect(await everyStoredValue()).toBe(before);
		expect((await call(lecturer)).status).toBe(200);
	});

	it('POST refuses a request from another site', async () => {
		const headers = { cookie: lecturer.cookie, origin: 'https://other.example' };
		for (const address of ['enrollments', 'enrollment-previews']) {
			const path = `/api/sections/${sectionId}/${address}`;
			const response = await send('POST', path, batchOf(), headers);
			expect(await response.json()).toMatchObject({ error: { code: 'cross_site_request' } });
		}
	});
});

describe('a first import', () => {
	it('makes accounts that can sign in, must change their password, and leak no key', async () => {
		expect(await (await sendBatch()).json()).toEqual({
			results: [
				{ studentNumber: '00012345', outcome: 'created' },
				{ studentNumber: '00012346', outcome: 'created' }
			]
		});

		expect(await (await signIn(SAMPLE_KEY, '00012345')).json()).toMatchObject({
			user: { name: 'Mahasiswa Contoh 1', role: 'student', mustChangePassword: true }
		});
		expect((await signIn(OTHER_KEY, '00012346')).status).toBe(200);
		expect(await listed()).toMatchObject([
			{ student: { studentNumber: '00012345', name: 'Mahasiswa Contoh 1' } },
			{ student: { studentNumber: '00012346', name: '=SUM(A1:A9)' } }
		]);
		const stored = await everyStoredValue();
		expect(stored).toContain(importId);
		expect(stored).not.toContain(SAMPLE_KEY);
		expect(stored).not.toContain(OTHER_KEY);
	});
});

describe('a batch that is sent again', () => {
	it('gives the same answer after a lost one, and touches nothing', async () => {
		const first = await (await sendBatch()).text();
		await env.DB.prepare(`update enrollments set status = 'removed'`).run();
		const stored = await everyStoredValue();
		const again = await sendBatch();

		expect(await again.text()).toBe(first);
		expect(await everyStoredValue()).toBe(stored);
	});

	it('is stored once when all copies arrive together', async () => {
		const copies = Array.from({ length: SIMULTANEOUS }, () => sendBatch());

		const answers = await Promise.all((await Promise.all(copies)).map((copy) => copy.text()));

		expect(new Set(answers).size).toBe(1);
		expect(answers[0]).toContain('"outcome":"created"');
		const tables = ['accounts', 'enrollments', 'student_import_batches'];
		expect(await Promise.all(tables.map(count))).toEqual([3, 2, 1]);
	});

	it.each([
		['another password', [{ ...FIRST, passwordKey: OTHER_KEY }, SECOND]],
		['another student', [FIRST, student('00012399', 'Mahasiswa Lain')]],
		['fewer students', [FIRST]]
	])('is refused with %s', async (_, students) => {
		await sendBatch();
		const stored = await everyStoredValue();

		const response = await sendBatch(batchOf(students));

		const { error } = await response.json<{ error: object }>();
		expect(error).toMatchObject({ status: 409, code: 'import_batch_mismatch' });
		expect(await everyStoredValue()).toBe(stored);
	});

	it('is a new batch for another section, and never shows the first answer', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const secondSectionId = await createSampleSection(lecturer, '1B');
		const otherSectionId = await createSampleSection(other);
		await sendBatch();
		const passwords = await rowsOf('accounts');

		const own = await sendBatch(batchOf(), secondSectionId);
		const foreign = await sendBatch(batchOf(), otherSectionId, other);

		for (const response of [own, foreign]) {
			expect(await outcomesOf(response)).toEqual(['enrolled', 'enrolled']);
		}
		expect(await rowsOf('accounts')).toEqual(passwords);
	});
});

describe('imports that meet each other', () => {
	it('report a new student as new only to the import whose password is stored', async () => {
		const secondSectionId = await createSampleSection(lecturer, '1B');
		for (let turn = 0; turn < RACES; turn += 1) {
			const studentNumber = String(30000 + turn);
			const keys = [SAMPLE_KEY, OTHER_KEY, 'c'.repeat(64)];
			const responses = await Promise.all(
				keys.map((key, index) => {
					const students = [student(studentNumber, 'Mahasiswa Contoh', key)];
					const body = batchOf(students, { importId: crypto.randomUUID() });
					return sendBatch(body, index === 0 ? sectionId : secondSectionId);
				})
			);

			const outcomes = (await Promise.all(responses.map(outcomesOf))).flat();
			const signedIn = [];
			for (const key of keys) signedIn.push((await signIn(key, studentNumber)).status === 200);
			expect(outcomes.filter((outcome) => outcome === 'created')).toHaveLength(1);
			expect(signedIn).toEqual(outcomes.map((outcome) => outcome === 'created'));
		}
	});

	it('undo the whole batch when one of its rows is refused by the database', async () => {
		await env.DB.prepare(
			`create trigger refuse_second before insert on enrollments when new.student_id = (select id from users where username = '00012346') begin select raise(abort, 'UNIQUE constraint failed: test'); end`
		).run();
		const before = await everyStoredValue();

		const failed = await sendBatch();

		expect(await failed.json()).toMatchObject({ error: { code: 'internal_error', status: 500 } });
		expect(await everyStoredValue()).toBe(before);
		await env.DB.prepare('drop trigger refuse_second').run();
		expect(await outcomesOf(await sendBatch())).toEqual(['created', 'created']);
		expect((await signIn(SAMPLE_KEY, '00012345')).status).toBe(200);
	});

	it('answer 404 and store nothing when the section is gone', async () => {
		const section = { id: MISSING_ID } as Parameters<typeof enrollStudents>[0];
		const before = await everyStoredValue();

		const attempt = enrollStudents(section, { importId, batchNumber: 0, students: [FIRST] });

		await expect(attempt).rejects.toMatchObject({ status: 404, code: 'section_not_found' });
		expect(await everyStoredValue()).toBe(before);
	});
});

describe('students who are already known', () => {
	it('are only enrolled, with their own name and password', async () => {
		const known = await createAccount('0100001', 'student');
		const before = await rowsOf('users');
		const response = await sendBatch(batchOf([student('0100001', 'Nama Lain', OTHER_KEY)]));

		expect(await outcomesOf(response)).toEqual(['enrolled']);
		expect(await rowsOf('users')).toEqual(before);
		expect((await signIn(SAMPLE_KEY, '0100001')).status).toBe(200);
		expect((await signIn(OTHER_KEY, '0100001')).status).toBe(401);
		expect(await listed()).toMatchObject([{ student: { id: known.id, name: 'Nama 0100001' } }]);
	});

	it('come back through the enrollment they had', async () => {
		const removed = await createAccount('0100001', 'student');
		const active = await createAccount('0100002', 'student');
		await enroll(sectionId, removed.id, 'removed');
		await enroll(sectionId, active.id);
		const ids = (await rowsOf('enrollments')).map(({ id }) => id);
		const students = [student('0100001', 'A', null), student('0100002', 'B', null)];

		const outcomes = await outcomesOf(await sendBatch(batchOf(students)));

		expect(outcomes).toEqual(['enrolled', 'already_enrolled']);

		const stored = await rowsOf('enrollments');
		expect(stored.map(({ id, status }) => [id, status])).toEqual(ids.map((id) => [id, 'active']));
	});

	it('are refused when the number belongs to a lecturer or has no account and no key', async () => {
		const students = [student('dosen.satu', 'A'), student('00012345', 'B', null), SECOND];

		const outcomes = await outcomesOf(await sendBatch(batchOf(students)));

		expect(outcomes).toEqual(['refused', 'refused', 'created']);
		expect(await listed()).toHaveLength(1);
		expect(await count('users')).toBe(2);
	});
});

describe('a refused body', () => {
	const tooMany = Array.from({ length: STUDENTS_PER_BATCH + 1 }, () => FIRST);
	const one = (change: Record<string, unknown>) => ({ students: [{ ...FIRST, ...change }] });

	it.each([
		['students', 'invalid', { students: null }],
		['students', 'required', { students: [] }],
		['students', 'too_many', { students: tooMany }],
		['importId', 'invalid', { importId: 'not-an-id' }],
		['batchNumber', 'invalid', { batchNumber: -1 }],
		['students.1.studentNumber', 'duplicate', { students: [FIRST, FIRST] }],
		['students.0.studentNumber', 'invalid', one({ studentNumber: 12345 })],
		['students.0.studentNumber', 'invalid', one({ studentNumber: '12 345' })],
		['students.0.name', 'required', one({ name: ' ' })],
		['students.0.name', 'too_long', one({ name: 'x'.repeat(101) })],
		['students.0.passwordKey', 'invalid', one({ passwordKey: 'plain' })],
		['students.0.passwordKey', 'invalid', one({ passwordKey: undefined })],
		['students.0.name', 'required', { students: [null] }]
	])('names %s as %s', async (field, code, change) => {
		const response = await sendBatch(batchOf([FIRST], change));

		expect(response.status).toBe(422);
		const { error } = await response.json<{ error: { code: string; fields: unknown[] } }>();
		expect(error.code).toBe('validation_failed');
		expect(error.fields).toContainEqual({ field, code });
		expect(await count('users')).toBe(1);
	});
});
