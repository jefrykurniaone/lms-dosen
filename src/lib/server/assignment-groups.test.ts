import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	count,
	createAccount,
	createRecord,
	createSampleSection,
	enroll,
	insertRow,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Member = { id: string; studentNumber: string; name: string };
type Group = { id: string; name: string; hasSubmission: boolean; members: Member[] };
type Roster = { groups: Group[]; ungroupedStudents: Member[] };

const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const DUE = '2090-01-05T23:59:59.999+07:00';

let lecturer: TestAccount;
let students: TestAccount[];
let sectionId: string;
let assignmentId: string;

function createAssignment(kind: string, section = sectionId): Promise<string> {
	const sample = { title: 'Tugas', instructions: '', dueAt: DUE, attachmentFileIds: [] };
	return createRecord(`sections/${section}/assignments`, { ...sample, kind }, lecturer);
}

function call(
	method: string,
	path: string,
	body?: unknown,
	account: TestAccount | null = lecturer,
	target = { sectionId, assignmentId }
) {
	const base = `/api/sections/${target.sectionId}/assignments/${target.assignmentId}`;
	return send(method, `${base}/${path}`, body, account ? { cookie: account.cookie } : {});
}

async function addGroup(name: string): Promise<string> {
	const response = await call('POST', 'groups', { name });
	return (await response.json<{ group: Group }>()).group.id;
}

async function roster(): Promise<Roster> {
	return (await call('GET', 'groups')).json();
}

async function codeOf(response: Response) {
	const { error } = await response.json<{ error: { code: string } }>();
	return [response.status, error.code];
}

function submit(groupId: string) {
	return insertRow('submissions', {
		id: crypto.randomUUID(),
		assignment_id: assignmentId,
		group_id: groupId,
		submitted_by: students[0]!.id,
		submitted_at: 0,
		revision: 1
	});
}

function beforeNextWrite(step: () => Promise<unknown>) {
	const batch = env.DB.batch.bind(env.DB);
	vi.spyOn(env.DB, 'batch').mockImplementationOnce(async (statements) => {
		await step();
		return batch(statements);
	});
}

function setKind(kind: string) {
	return env.DB.prepare('update assignments set kind = ? where id = ?')
		.bind(kind, assignmentId)
		.run();
}

const EVERY_ADDRESS = [
	['GET', 'groups'],
	['POST', 'groups'],
	['PATCH', `groups/${MISSING_ID}`],
	['DELETE', `groups/${MISSING_ID}`],
	['PUT', `group-memberships/${MISSING_ID}`],
	['DELETE', `group-memberships/${MISSING_ID}`],
	['POST', 'group-copies']
] as const;

const bodyOf = (method: string) =>
	method === 'GET' || method === 'DELETE'
		? undefined
		: { name: 'Lain', groupId: MISSING_ID, sourceAssignmentId: MISSING_ID };

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
	students = [];
	for (const username of ['90000000002', '90000000001']) {
		const student = await createAccount(username, 'student');
		await enroll(sectionId, student.id);
		students.push(student);
	}
	assignmentId = await createAssignment('group');
});

afterEach(() => vi.restoreAllMocks());

describe('the groups of an assignment', () => {
	it('lists them in natural order with the ungrouped students by number', async () => {
		await addGroup('Kelompok 10');
		const second = await addGroup('  Kelompok 2 ');
		await call('PUT', `group-memberships/${students[0]!.id}`, { groupId: second });
		const { groups, ungroupedStudents } = await roster();
		expect(groups.map(({ name }) => name)).toEqual(['Kelompok 2', 'Kelompok 10']);
		expect(groups[0]).toEqual({
			id: second,
			name: 'Kelompok 2',
			hasSubmission: false,
			hasScore: false,
			score: null,
			members: [{ id: students[0]!.id, studentNumber: '90000000002', name: 'Nama 90000000002' }]
		});
		expect(ungroupedStudents.map(({ studentNumber }) => studentNumber)).toEqual(['90000000001']);
	});

	it('creates and renames one, and refuses a taken or empty name', async () => {
		const response = await call('POST', 'groups', { name: 'Kelompok 1' });
		expect(response.status).toBe(201);
		const { group } = await response.json<{ group: Group }>();
		expect(group).toMatchObject({ name: 'Kelompok 1', hasSubmission: false, members: [] });
		const other = await addGroup('Kelompok 2');
		await submit(other);
		const renamed = await call('PATCH', `groups/${other}`, { name: 'Kelompok Dua' });
		expect(await renamed.json()).toMatchObject({
			group: { id: other, name: 'Kelompok Dua', hasSubmission: true }
		});
		for (const [method, path] of [
			['POST', 'groups'],
			['PATCH', `groups/${other}`]
		] as const) {
			const taken = await call(method, path, { name: 'kelompok 1' });
			expect(await codeOf(taken)).toEqual([409, 'already_exists']);
			const empty = await call(method, path, { name: ' ' });
			expect(await codeOf(empty)).toEqual([422, 'validation_failed']);
		}
		expect(await count('assignment_groups')).toBe(2);
	});

	it('deletes one and returns its members to the ungrouped list', async () => {
		const group = await addGroup('Kelompok 1');
		await call('PUT', `group-memberships/${students[0]!.id}`, { groupId: group });
		expect((await call('DELETE', `groups/${group}`)).status).toBe(204);
		expect((await roster()).ungroupedStudents).toHaveLength(2);
		expect(await count('assignment_group_members')).toBe(0);
		expect(await codeOf(await call('DELETE', `groups/${group}`))).toEqual([404, 'group_not_found']);
	});

	it.each([false, true])(
		'keeps a group with a submission (arriving just before the delete: %s)',
		async (isLate) => {
			const group = await addGroup('Kelompok 1');
			if (isLate) beforeNextWrite(() => submit(group));
			else await submit(group);
			expect(await codeOf(await call('DELETE', `groups/${group}`))).toEqual([409, 'in_use']);
			expect((await roster()).groups).toHaveLength(1);
		}
	);
});

describe('an individual assignment', () => {
	it('answers assignment_not_grouped to every change and writes nothing', async () => {
		const group = await addGroup('Kelompok 1');
		await call('PUT', `group-memberships/${students[0]!.id}`, { groupId: group });
		await setKind('individual');
		const changes = [
			['POST', 'groups', { name: 'Lain' }],
			['PATCH', `groups/${group}`, { name: 'Lain' }],
			['DELETE', `groups/${group}`],
			['PUT', `group-memberships/${students[1]!.id}`, { groupId: group }],
			['DELETE', `group-memberships/${students[0]!.id}`],
			['POST', 'group-copies', { sourceAssignmentId: await createAssignment('group') }]
		] as const;
		for (const [method, path, body] of changes) {
			const response = await call(method, path, body);
			expect(await codeOf(response)).toEqual([409, 'assignment_not_grouped']);
		}
		await setKind('group');
		const { groups } = await roster();
		expect(groups.map(({ name, members }) => [name, members.length])).toEqual([['Kelompok 1', 1]]);
		expect(await count('assignment_groups')).toBe(1);
	});

	it('takes no new group when the kind changed just before the delete', async () => {
		const group = await addGroup('Kelompok 1');
		beforeNextWrite(() => setKind('individual'));
		const response = await call('DELETE', `groups/${group}`);
		expect(await codeOf(response)).toEqual([409, 'assignment_not_grouped']);
		expect(await count('assignment_groups')).toBe(1);
	});
});

describe('who may manage the groups', () => {
	it('refuses every address to everyone but the lecturer of the Kelas', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		for (const [method, path] of EVERY_ADDRESS) {
			const body = bodyOf(method);
			expect((await call(method, path, body, students[0])).status).toBe(403);
			expect((await call(method, path, body, other)).status).toBe(404);
			expect((await call(method, path, body, null)).status).toBe(401);
		}
		expect(await count('assignment_groups')).toBe(0);
	});

	it('refuses every change from another site', async () => {
		const headers = { cookie: lecturer.cookie, origin: 'https://elsewhere.example' };
		const base = `/api/sections/${sectionId}/assignments/${assignmentId}`;
		for (const [method, path] of EVERY_ADDRESS.slice(1)) {
			const response = await send(method, `${base}/${path}`, bodyOf(method), headers);
			expect(await codeOf(response)).toEqual([403, 'cross_site_request']);
		}
	});

	it('does not reach a group through another assignment or Kelas', async () => {
		const group = await addGroup('Kelompok 1');
		const sibling = { sectionId, assignmentId: await createAssignment('group') };
		const attempts = [
			['PATCH', `groups/${group}`, { name: 'Lain' }],
			['DELETE', `groups/${group}`],
			['PUT', `group-memberships/${students[0]!.id}`, { groupId: group }]
		] as const;
		for (const [method, path, body] of attempts) {
			const response = await call(method, path, body, lecturer, sibling);
			expect(await codeOf(response)).toEqual([404, 'group_not_found']);
		}
		const second = await createSampleSection(lecturer, '1B');
		const foreign = { sectionId, assignmentId: await createAssignment('group', second) };
		for (const [method, path] of EVERY_ADDRESS.slice(0, -1)) {
			const response = await call(method, path, bodyOf(method), lecturer, foreign);
			expect(await codeOf(response)).toEqual([404, 'assignment_not_found']);
		}
		const { groups } = await roster();
		expect(groups).toMatchObject([{ name: 'Kelompok 1', members: [] }]);
	});
});
