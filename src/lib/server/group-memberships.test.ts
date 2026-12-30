import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	count,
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

type Group = { id: string; members: { id: string }[] };

const DUE = '2090-01-05T23:59:59.999+07:00';
const MISSING_ID = '00000000-0000-4000-8000-00000000dead';

let lecturer: TestAccount;
let student: TestAccount;
let sectionId: string;
let assignmentId: string;
let first: string;
let second: string;

function call(method: string, path: string, body?: unknown, account = lecturer) {
	const base = `/api/sections/${sectionId}/assignments/${assignmentId}`;
	return send(method, `${base}/${path}`, body, { cookie: account.cookie });
}

async function addGroup(name: string): Promise<string> {
	const response = await call('POST', 'groups', { name });
	return (await response.json<{ group: Group }>()).group.id;
}

const place = (groupId: unknown, studentId = student.id) =>
	call('PUT', `group-memberships/${studentId}`, { groupId });

const take = (studentId = student.id) => call('DELETE', `group-memberships/${studentId}`);

async function memberships(): Promise<unknown[]> {
	const { results } = await env.DB.prepare('select group_id from assignment_group_members').all();
	return results.map(({ group_id }) => group_id);
}

async function codeOf(response: Response) {
	const { error } = await response.json<{ error: { code: string } }>();
	return [response.status, error.code];
}

function beforeNextWrite(step: () => Promise<unknown>) {
	const batch = env.DB.batch.bind(env.DB);
	vi.spyOn(env.DB, 'batch').mockImplementationOnce(async (statements) => {
		await step();
		return batch(statements);
	});
}

function setStatus(status: string) {
	return env.DB.prepare('update enrollments set status = ? where student_id = ?')
		.bind(status, student.id)
		.run();
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
	student = await createAccount('90000000001', 'student');
	await enroll(sectionId, student.id);
	const sample = { title: 'Tugas', instructions: '', kind: 'group', dueAt: DUE };
	const body = { ...sample, attachmentFileIds: [] };
	assignmentId = await createRecord(`sections/${sectionId}/assignments`, body, lecturer);
	first = await addGroup('Kelompok 1');
	second = await addGroup('Kelompok 2');
});

afterEach(() => vi.restoreAllMocks());

describe('placing a student', () => {
	it('places, moves and removes, also a second time', async () => {
		const response = await place(first);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			membership: { studentId: student.id, groupId: first }
		});
		expect((await place(second)).status).toBe(200);
		expect(await memberships()).toEqual([second]);
		expect((await take()).status).toBe(204);
		expect((await take()).status).toBe(204);
		expect(await memberships()).toEqual([]);
	});

	it('ends in exactly one group when two placements run at once', async () => {
		const answers = await Promise.all([place(first), place(second)]);
		expect(answers.map(({ status }) => status)).toEqual([200, 200]);
		expect(await memberships()).toHaveLength(1);
	});

	it('keeps the later write when another placement lands in between', async () => {
		beforeNextWrite(() => place(second));
		expect((await place(first)).status).toBe(200);
		expect(await memberships()).toEqual([first]);
	});

	it('refuses anyone without an active enrollment, and a missing group id', async () => {
		const outsider = await createAccount('90000000002', 'student');
		for (const studentId of [outsider.id, lecturer.id, MISSING_ID]) {
			expect(await codeOf(await place(first, studentId))).toEqual([404, 'student_not_found']);
			expect(await codeOf(await take(studentId))).toEqual([404, 'student_not_found']);
		}
		expect(await codeOf(await place(undefined))).toEqual([422, 'validation_failed']);
		expect(await codeOf(await place(MISSING_ID))).toEqual([404, 'group_not_found']);
		expect(await memberships()).toEqual([]);
	});

	it('places nobody who is removed just before the write', async () => {
		beforeNextWrite(() => setStatus('removed'));
		expect(await codeOf(await place(first))).toEqual([404, 'student_not_found']);
		expect(await count('assignment_group_members')).toBe(0);
	});

	it('writes nothing when the group is deleted just before the write', async () => {
		await place(second);
		beforeNextWrite(() => call('DELETE', `groups/${first}`));
		expect(await codeOf(await place(first))).toEqual([404, 'group_not_found']);
		expect(await memberships()).toEqual([second]);
	});

	it.each([
		['placement', () => place(second)],
		['removal', () => take()]
	])('keeps the membership when the kind changes just before the %s', async (_name, attempt) => {
		await place(first);
		beforeNextWrite(() => env.DB.prepare(`update assignments set kind = 'individual'`).run());
		expect(await codeOf(await attempt())).toEqual([409, 'assignment_not_grouped']);
		expect(await memberships()).toEqual([first]);
	});
});

describe('a student who is removed from the Kelas', () => {
	const members = async () => {
		const { groups } = await (await call('GET', 'groups')).json<{ groups: Group[] }>();
		return groups.map((group) => group.members.map(({ id }) => id));
	};

	it('disappears and returns to the same group when active again', async () => {
		await place(second);
		await setStatus('removed');
		expect(await members()).toEqual([[], []]);
		expect(await codeOf(await take())).toEqual([404, 'student_not_found']);
		expect(await memberships()).toEqual([second]);
		await setStatus('active');
		expect(await members()).toEqual([[], [student.id]]);
	});

	it('keeps the membership when removed just before the removal from the group', async () => {
		await place(first);
		beforeNextWrite(() => setStatus('removed'));
		expect(await codeOf(await take())).toEqual([404, 'student_not_found']);
		expect(await memberships()).toEqual([first]);
	});
});

describe('moving a member of a group with a submission', () => {
	async function submittedBy(groupId: string): Promise<string> {
		const fileId = await createFileRow(lecturer, { state: 'attached' });
		await env.FILES.put(fileId, SAMPLE_PDF);
		const id = crypto.randomUUID();
		await insertRow('submissions', {
			id,
			assignment_id: assignmentId,
			group_id: groupId,
			submitted_by: student.id,
			submitted_at: 0,
			revision: 1
		});
		await insertRow('submission_items', { submission_id: id, position: 0, file_id: fileId });
		return fileId;
	}

	async function statusesOf(fileIds: string[]): Promise<number[]> {
		const headers = { cookie: student.cookie };
		const open = (id: string) =>
			send('GET', `/api/sections/${sectionId}/files/${id}`, undefined, headers);
		return Promise.all(fileIds.map(async (id) => (await open(id)).status));
	}

	it('moves the access to the file from the old group to the new one', async () => {
		await place(first);
		const files = [await submittedBy(first), await submittedBy(second)];
		expect(await statusesOf(files)).toEqual([200, 404]);
		expect((await place(second)).status).toBe(200);
		expect(await statusesOf(files)).toEqual([404, 200]);
		expect((await take()).status).toBe(204);
		expect(await statusesOf(files)).toEqual([404, 404]);
		expect(await count('submissions')).toBe(2);
	});
});
