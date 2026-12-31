import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusList } from '#lib/server/submission-status.ts';
import {
	createAccount,
	createFileRow,
	createRecord,
	createSampleSection,
	enroll,
	insertRow,
	SAMPLE_PDF,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Kind = 'individual' | 'group';
type Owner = { studentId: string } | { groupId: string };

const LINK = 'https://youtu.be/abc';
const DUE = Date.parse('2090-01-05T23:59:59.999+07:00');
const EARLIER = DUE - 1000;
const LATER = DUE + 1;
const CLASS_SIZE = 100;
const ON_TIME_COUNT = 40;
const LATE_COUNT = 25;

let lecturer: TestAccount;
let sectionId: string;
let assignmentId: string;

const address = (id = assignmentId) => `/api/sections/${sectionId}/assignments/${id}`;
const asLecturer = (method: string, path: string, body?: unknown) =>
	send(method, `${address()}${path}`, body, { cookie: lecturer.cookie });

async function assign(kind: Kind) {
	const body = { title: 'Tugas', instructions: '', kind, attachmentFileIds: [] };
	const sent = { ...body, dueAt: new Date(DUE).toISOString() };
	assignmentId = await createRecord(`sections/${sectionId}/assignments`, sent, lecturer);
}

async function addStudent(number: number, status: 'active' | 'removed' = 'active') {
	const id = crypto.randomUUID();
	const username = `9${String(number).padStart(10, '0')}`;
	await insertRow('users', {
		id,
		name: `Mahasiswa ${number}`,
		email: `${id}@contoh.invalid`,
		username,
		role: 'student',
		created_at: 0,
		updated_at: 0
	});
	await enroll(sectionId, id, status);
	return { id, username, cookie: '' };
}

async function handIn(owner: Owner, senderId: string, submittedAt: number) {
	const id = crypto.randomUUID();
	await insertRow('submissions', {
		id,
		assignment_id: assignmentId,
		student_id: 'studentId' in owner ? owner.studentId : null,
		group_id: 'groupId' in owner ? owner.groupId : null,
		submitted_by: senderId,
		submitted_at: submittedAt,
		revision: 1
	});
	await insertRow('submission_items', { submission_id: id, position: 0, url: LINK });
	return id;
}

async function group(name: string, ...members: { id: string }[]): Promise<string> {
	const response = await asLecturer('POST', '/groups', { name });
	const { group: created } = await response.json<{ group: { id: string } }>();
	for (const { id } of members) {
		await asLecturer('PUT', `/group-memberships/${id}`, { groupId: created.id });
	}
	return created.id;
}

async function list(): Promise<StatusList> {
	const response = await asLecturer('GET', '/submissions');
	expect(response.status).toBe(200);
	return response.json();
}

const statusesOf = ({ submissions }: StatusList) => submissions.map(({ status }) => status);
const countOf = (answer: StatusList, wanted: string) =>
	statusesOf(answer).filter((status) => status === wanted).length;

async function queriesOfOneList(): Promise<number> {
	const prepare = vi.spyOn(env.DB, 'prepare');
	await list();
	const queries = prepare.mock.calls.length;
	prepare.mockRestore();
	return queries;
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('the status of an individual assignment', () => {
	beforeEach(() => assign('individual'));

	it('counts 100 students in one request, without the removed one', async () => {
		for (let number = 0; number < CLASS_SIZE; number += 1) {
			const { id } = await addStudent(number);
			if (number >= ON_TIME_COUNT + LATE_COUNT) continue;
			await handIn({ studentId: id }, id, number < ON_TIME_COUNT ? DUE : LATER);
		}
		const removed = await addStudent(CLASS_SIZE, 'removed');
		await handIn({ studentId: removed.id }, removed.id, EARLIER);

		const answer = await list();

		expect(answer.submissions).toHaveLength(CLASS_SIZE);
		expect(countOf(answer, 'submitted')).toBe(ON_TIME_COUNT);
		expect(countOf(answer, 'late')).toBe(LATE_COUNT);
		expect(countOf(answer, 'missing')).toBe(CLASS_SIZE - ON_TIME_COUNT - LATE_COUNT);
		expect(answer.submissionCount).toBe(ON_TIME_COUNT + LATE_COUNT + 1);
		expect(answer.ungroupedStudents).toEqual([]);
		const numbers = answer.submissions.map(({ owner }) =>
			owner.kind === 'student' ? owner.studentNumber : ''
		);
		expect(numbers).toEqual([...numbers].sort());
	});

	it('asks the database a fixed number of queries', async () => {
		const first = await addStudent(0);
		await handIn({ studentId: first.id }, first.id, EARLIER);
		const forOne = await queriesOfOneList();
		for (let number = 1; number < CLASS_SIZE; number += 1) {
			const { id } = await addStudent(number);
			await handIn({ studentId: id }, id, EARLIER);
		}

		expect(await queriesOfOneList()).toBe(forOne);
	});

	it('answers each row with its sender, its time and its items in order', async () => {
		const student = await addStudent(1);
		await addStudent(2);
		const submissionId = await handIn({ studentId: student.id }, student.id, LATER);
		const fileId = await createFileRow(lecturer, { state: 'attached' });
		await insertRow('submission_items', {
			submission_id: submissionId,
			position: 1,
			file_id: fileId
		});

		const [handed, missing] = (await list()).submissions;

		expect(handed).toEqual({
			owner: {
				kind: 'student',
				id: student.id,
				name: 'Mahasiswa 1',
				studentNumber: student.username
			},
			status: 'late',
			submittedAt: new Date(LATER).toISOString(),
			submittedBy: { name: 'Mahasiswa 1' },
			items: [
				{ url: LINK },
				{ file: { id: fileId, name: 'contoh.pdf', format: 'pdf', sizeBytes: SAMPLE_PDF.length } }
			],
			isChangedAfterGrading: false
		});
		expect(missing).toMatchObject({
			status: 'missing',
			submittedAt: null,
			submittedBy: null,
			items: [],
			isChangedAfterGrading: false
		});
	});

	it('lists every active student although the assignment once had groups', async () => {
		const student = await addStudent(1);
		await addStudent(2);
		await asLecturer('PATCH', '', { kind: 'group' });
		await group('Kelompok 1', student);
		await asLecturer('PATCH', '', { kind: 'individual' });

		const answer = await list();

		expect(statusesOf(answer)).toEqual(['missing', 'missing']);
		expect(answer.ungroupedStudents).toEqual([]);
	});
});

describe('the status of a group assignment', () => {
	beforeEach(() => assign('group'));

	it('has one row per group and names the students without one apart', async () => {
		const [one, two, loose, gone] = [
			await addStudent(1),
			await addStudent(2),
			await addStudent(3),
			await addStudent(4)
		];
		const answered = await group('Kelompok 1', one, two, gone);
		await group('Kelompok 2');
		await handIn({ groupId: answered }, gone.id, EARLIER);
		await env.DB.prepare("update enrollments set status = 'removed' where student_id = ?")
			.bind(gone.id)
			.run();

		const answer = await list();

		expect(answer.submissions).toMatchObject([
			{
				owner: { kind: 'group', id: answered, name: 'Kelompok 1' },
				status: 'submitted',
				submittedBy: { name: 'Mahasiswa 4' },
				items: [{ url: LINK }]
			},
			{ owner: { name: 'Kelompok 2', members: [] }, status: 'missing' }
		]);
		const [first] = answer.submissions;
		expect(first?.owner).toMatchObject({ members: [{ id: one.id }, { id: two.id }] });
		expect(answer.ungroupedStudents).toEqual([
			{ id: loose.id, name: 'Mahasiswa 3', studentNumber: loose.username }
		]);
		expect(answer.submissionCount).toBe(1);
	});
});

describe('who may read the status', () => {
	beforeEach(() => assign('individual'));

	async function statusFor(account: { cookie: string }, path = `${address()}/submissions`) {
		return (await send('GET', path, undefined, { cookie: account.cookie })).status;
	}

	it('refuses a student, another lecturer and a visitor', async () => {
		const student = await createAccount('90000000001', 'student');
		await enroll(sectionId, student.id);
		const other = await createAccount('dosen.dua', 'lecturer');

		expect(await statusFor(student)).toBe(403);
		expect(await statusFor(other)).toBe(404);
		expect(await statusFor({ cookie: '' })).toBe(401);
	});

	it('does not find the assignment of another Kelas', async () => {
		const otherSection = await createSampleSection(lecturer, '1B');
		const path = `/api/sections/${otherSection}/assignments/${assignmentId}/submissions`;

		expect(await statusFor(lecturer, path)).toBe(404);
	});
});
