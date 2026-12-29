import { exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { derivePasswordKey } from '#lib/password-key.ts';
import {
	continueImport,
	fetchPreviews,
	isFinished,
	newPasswords,
	startImport,
	stopImport,
	STUDENTS_PER_BATCH,
	STUDENTS_PER_PREVIEW
} from '#lib/student-import/send-batches.ts';
import {
	count,
	createAccount,
	createSampleSection,
	enroll,
	ORIGIN,
	signIn as signInWithKey,
	type TestAccount
} from '../../../test/setup.ts';

type Answer = (send: () => Promise<Response>) => Promise<Response>;

const NEW_STUDENTS = STUDENTS_PER_BATCH + 2;
const TIMEOUT_MS = 60_000;

let lecturer: TestAccount;
let sectionId: string;
let bodies: string[];

function connectThrough(answer: Answer = (send) => send()) {
	vi.stubGlobal('fetch', (path: string, init: RequestInit & { body: string }) => {
		const request = new Request(new URL(path, ORIGIN), init);
		request.headers.set('cookie', lecturer.cookie);
		bodies.push(init.body);
		return answer(() => exports.default!.fetch(request));
	});
}

function newStudents(length: number) {
	return Array.from({ length }, (_, index) => ({
		studentNumber: `000${20000 + index}`,
		name: `Mahasiswa Contoh ${index + 1}`,
		hasAccount: false
	}));
}

async function canSignIn(studentNumber: string, password: string): Promise<boolean> {
	const key = await derivePasswordKey(password, studentNumber);
	return (await signInWithKey(key, studentNumber)).status === 200;
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
	bodies = [];
	connectThrough();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('an import', { timeout: TIMEOUT_MS }, () => {
	it('reaches the server in batches, with progress and passwords that work', async () => {
		const run = startImport(sectionId, newStudents(NEW_STUDENTS));
		const progress: number[] = [];
		connectThrough((send) => {
			progress.push(run.preparedCount);
			return send();
		});

		await continueImport(run);

		expect(isFinished(run)).toBe(true);
		expect(run.total).toBe(NEW_STUDENTS);
		expect(progress).toEqual([STUDENTS_PER_BATCH, NEW_STUDENTS]);
		expect(bodies.map((body) => (JSON.parse(body) as { students: [] }).students.length)).toEqual([
			STUDENTS_PER_BATCH,
			2
		]);
		const passwords = newPasswords(run);
		expect(passwords).toHaveLength(NEW_STUDENTS);
		for (const { password } of passwords) expect(bodies.join()).not.toContain(password);
		const { studentNumber = '', password = '' } = passwords.at(-1) ?? {};
		expect(await canSignIn(studentNumber, password)).toBe(true);
	});

	it('continues after a lost answer with the same batch and the same passwords', async () => {
		let requests = 0;
		connectThrough(async (send) => {
			const response = await send();
			requests += 1;
			if (requests === 2) throw new TypeError('connection lost');
			return response;
		});
		const run = startImport(sectionId, newStudents(NEW_STUDENTS));

		await expect(continueImport(run)).rejects.toMatchObject({ code: 'network_error' });
		expect(isFinished(run)).toBe(false);
		expect(newPasswords(run)).toHaveLength(STUDENTS_PER_BATCH);
		expect(await count('enrollments')).toBe(NEW_STUDENTS);
		await continueImport(run);

		expect(isFinished(run)).toBe(true);
		expect(bodies[2]).toBe(bodies[1]);
		expect(await count('enrollments')).toBe(NEW_STUDENTS);
		const last = newPasswords(run).at(-1);
		expect(newPasswords(run)).toHaveLength(NEW_STUDENTS);
		expect(await canSignIn(String(last?.studentNumber), String(last?.password))).toBe(true);
	});

	it('sends nothing more once it is stopped', async () => {
		const run = startImport(sectionId, newStudents(NEW_STUDENTS));

		const sending = continueImport(run);
		stopImport(run);
		await sending;

		expect(bodies).toEqual([]);
		expect(await count('student_import_batches')).toBe(0);
	});

	it('hands over no password for a student that somebody else created first', async () => {
		const [student] = newStudents(1);
		const run = startImport(sectionId, student ? [student] : []);
		await createAccount('00020000', 'student');

		await continueImport(run);

		expect(run.enrolled).toMatchObject([{ outcome: 'enrolled', password: null }]);
		expect(newPasswords(run)).toEqual([]);
	});

	it('sends no key for a student who has an account', async () => {
		await createAccount('0100001', 'student');
		const known = { studentNumber: '0100001', name: 'Nama Lain', hasAccount: true };
		const run = startImport(sectionId, [known]);

		await continueImport(run);

		expect(bodies[0]).toContain('"passwordKey":null');
		expect(run.enrolled).toMatchObject([{ outcome: 'enrolled', password: null }]);
	});
});

describe('fetchPreviews', () => {
	it('tells new students from known, enrolled and unavailable ones', async () => {
		const active = await createAccount('0100001', 'student');
		const removed = await createAccount('0100002', 'student');
		await enroll(sectionId, active.id);
		await enroll(sectionId, removed.id, 'removed');

		expect(
			await fetchPreviews(sectionId, ['00012345', '0100001', 'dosen.satu', '0100002'])
		).toEqual([
			{ studentNumber: '00012345', status: 'new', accountName: null },
			{ studentNumber: '0100001', status: 'enrolled', accountName: 'Nama 0100001' },
			{ studentNumber: 'dosen.satu', status: 'unavailable', accountName: null },
			{ studentNumber: '0100002', status: 'has_account', accountName: 'Nama 0100002' }
		]);
	});

	it('asks for a long list in parts', async () => {
		const numbers = Array.from(
			{ length: STUDENTS_PER_PREVIEW + 1 },
			(_, index) => `n${100 + index}`
		);

		const previews = await fetchPreviews(sectionId, numbers);

		expect(previews.map(({ studentNumber }) => studentNumber)).toEqual(numbers);
		expect(bodies).toHaveLength(2);
	});

	it.each([
		['studentNumbers.1', 'invalid', ['00012345', '1']],
		['studentNumbers.1', 'duplicate', ['00012345', '00012345']],
		['studentNumbers.0', 'invalid', [12345]]
	])('is refused with %s %s', async (field, code, numbers) => {
		await expect(fetchPreviews(sectionId, numbers as string[])).rejects.toMatchObject({
			status: 422,
			fields: [{ field, code }]
		});
	});
});
