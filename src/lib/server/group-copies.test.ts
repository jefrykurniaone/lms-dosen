import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	count,
	createAccount,
	createAssessment,
	createParallelSection,
	createRecord,
	createSampleSection,
	enroll,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Group = { id: string; name: string; members: { id: string }[] };
type Copy = { groups: Group[]; skippedStudents: number };

const DUE = '2090-01-05T23:59:59.999+07:00';
const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const STUDENTS = 100;
const GROUPS = 7;
const REMOVED_EVERY = 10;
const ASSESSMENT = 'proyek';
const FULL_WEIGHT = 10_000;

let lecturer: TestAccount;
let sectionId: string;
let source: string;
let target: string;

function createAssignment(kind = 'group', section = sectionId): Promise<string> {
	const sample = { title: 'Tugas', instructions: '', dueAt: DUE, attachmentFileIds: [] };
	return createRecord(`sections/${section}/assignments`, { ...sample, kind }, lecturer);
}

function call(method: string, assignmentId: string, path: string, body?: unknown) {
	const address = `/api/sections/${sectionId}/assignments/${assignmentId}/${path}`;
	return send(method, address, body, { cookie: lecturer.cookie });
}

const copy = (sourceAssignmentId: unknown, to = target) =>
	call('POST', to, 'group-copies', { sourceAssignmentId });

async function codeOf(response: Response) {
	const { error } = await response.json<{ error: { code: string } }>();
	return [response.status, error.code];
}

async function addGroup(assignmentId: string, name: string): Promise<string> {
	const response = await call('POST', assignmentId, 'groups', { name });
	return (await response.json<{ group: Group }>()).group.id;
}

const onSection = (method: string, path: string, body?: unknown, section = sectionId) =>
	send(method, `/api/sections/${section}/${path}`, body, { cookie: lecturer.cookie });

async function saveScheme(): Promise<void> {
	const response = await onSection('PUT', 'grading-scheme', {
		revision: null,
		components: [{ id: null, name: 'Tugas', weight: FULL_WEIGHT }],
		rubricMinimums: [0, 2000, 4100, 6100, 8100],
		letterGrades: [{ name: 'E', minimum: 0 }]
	});
	const { scheme } = await response.json<{ scheme: { components: { id: string }[] } }>();
	await createAssessment(scheme.components[0]!.id, { id: ASSESSMENT });
}

const link = (assignmentId: string, section = sectionId) =>
	onSection('PUT', `assessment-links/${assignmentId}`, { assessmentId: ASSESSMENT }, section);

const fillWithZero = (section = sectionId) =>
	onSection('POST', `assessments/${ASSESSMENT}/zero-fills`, {}, section);

function studentStatements(position: number, groupId: string) {
	const id = `siswa-${position}`;
	const status = position % REMOVED_EVERY === 0 ? 'removed' : 'active';
	return [
		env.DB.prepare(
			`insert into users (id, name, email, username, role, created_at, updated_at) values (?, ?, ?, ?, 'student', 0, 0)`
		).bind(id, `Nama ${id}`, `${id}@contoh.example`, String(90_000_000_000 + position)),
		env.DB.prepare(
			'insert into enrollments (id, section_id, student_id, status, created_at, updated_at) values (?, ?, ?, ?, 0, 0)'
		).bind(crypto.randomUUID(), sectionId, id, status),
		env.DB.prepare(
			'insert into assignment_group_members (assignment_id, student_id, group_id) values (?, ?, ?)'
		).bind(source, id, groupId)
	];
}

async function fillSource(students = STUDENTS): Promise<void> {
	const groups: string[] = [];
	for (let number = 1; number <= GROUPS; number += 1) {
		groups.push(await addGroup(source, `Kelompok ${number}`));
	}
	const positions = Array.from({ length: students }, (_, index) => index + 1);
	await env.DB.batch(
		positions.flatMap((position) => studentStatements(position, groups[position % GROUPS]!))
	);
}

const shape = ({ groups }: Copy) =>
	groups.map(({ name, members }) => [name, members.map(({ id }) => id)]);

function beforeNextWrite(step: () => Promise<unknown>) {
	const batch = env.DB.batch.bind(env.DB);
	vi.spyOn(env.DB, 'batch').mockImplementationOnce(async (statements) => {
		await step();
		return batch(statements);
	});
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
	source = await createAssignment();
	target = await createAssignment();
});

afterEach(() => vi.restoreAllMocks());

describe('copying the groups of another assignment', () => {
	it('copies 100 students in one request and skips the removed ones', async () => {
		await fillSource();
		const response = await copy(source);
		expect(response.status).toBe(201);
		const copied = await response.json<Copy>();
		const skipped = STUDENTS / REMOVED_EVERY;
		expect(copied.skippedStudents).toBe(skipped);
		expect(copied.groups).toHaveLength(GROUPS);
		const listed = await (await call('GET', source, 'groups')).json<Copy>();
		expect(shape(copied)).toEqual(shape(listed));
		expect(copied.groups.flatMap(({ members }) => members)).toHaveLength(STUDENTS - skipped);
		expect(copied.groups.map(({ id }) => id)).not.toContain(listed.groups[0]!.id);
		expect(await count('assignment_group_members')).toBe(STUDENTS * 2 - skipped);
	});

	it('copies the names of groups without members, and nothing from no groups', async () => {
		const empty = await copy(source);
		expect(await empty.json()).toEqual({ groups: [], skippedStudents: 0 });
		await addGroup(source, 'Kelompok 1');
		const copied = await (await copy(source)).json<Copy>();
		expect(shape(copied)).toEqual([['Kelompok 1', []]]);
	});

	it('refuses while the assignment has groups', async () => {
		await fillSource(GROUPS);
		await addGroup(target, 'Sudah ada');
		expect(await codeOf(await copy(source))).toEqual([409, 'groups_exist']);
		expect(await count('assignment_groups')).toBe(GROUPS + 1);
		expect(await count('assignment_group_members')).toBe(GROUPS);
	});

	it.each(['Kelompok 1', 'Sudah ada'])(
		'writes nothing when the group "%s" appears just before the write',
		async (name) => {
			await fillSource(GROUPS);
			beforeNextWrite(() => addGroup(target, name));
			expect(await codeOf(await copy(source))).toEqual([409, 'groups_exist']);
			expect(await count('assignment_groups')).toBe(GROUPS + 1);
			expect(await count('assignment_group_members')).toBe(GROUPS);
		}
	);

	it('skips a student who is removed just before the write', async () => {
		await fillSource(GROUPS);
		beforeNextWrite(() =>
			env.DB.prepare(`update enrollments set status = 'removed' where student_id = 'siswa-3'`).run()
		);
		const copied = await (await copy(source)).json<Copy>();
		expect(copied.skippedStudents).toBe(1);
		expect(copied.groups.flatMap(({ members }) => members)).toHaveLength(GROUPS - 1);
	});

	it('takes only another group assignment of the same Kelas as source', async () => {
		await addGroup(source, 'Kelompok 1');
		const second = await createSampleSection(lecturer, '1B');
		const foreign = await createAssignment('group', second);
		await env.DB.prepare(
			`insert into assignment_groups (id, assignment_id, name, name_key, created_at, updated_at) values ('asing', ?, 'Asing', 'asing', 0, 0)`
		)
			.bind(foreign)
			.run();
		const individual = await createAssignment('individual');
		for (const unusable of [foreign, individual, target, MISSING_ID]) {
			expect(await codeOf(await copy(unusable))).toEqual([422, 'validation_failed']);
		}
		expect(await codeOf(await copy(undefined))).toEqual([422, 'validation_failed']);
		expect(await count('assignment_groups')).toBe(2);
	});
});

describe('copying into an assignment with scores', () => {
	beforeEach(async () => {
		await fillSource(GROUPS);
		await saveScheme();
	});

	async function expectRefused(): Promise<void> {
		expect(await codeOf(await copy(source))).toEqual([409, 'assignment_scored']);
		expect(await count('assignment_groups')).toBe(GROUPS);
		expect(await count('assignment_group_members')).toBe(GROUPS);
	}

	it('refuses after the empty scores were filled with 0', async () => {
		await link(target);
		expect((await fillWithZero()).status).toBe(200);
		await expectRefused();
	});

	it('writes nothing when a score arrives just before the write', async () => {
		await link(target);
		beforeNextWrite(() => fillWithZero());
		await expectRefused();
		expect(await count('scores')).toBe(GROUPS);
	});

	it('copies when only the source assignment has scores', async () => {
		await link(source);
		await fillWithZero();
		expect(await count('group_scores')).toBe(GROUPS);
		expect((await copy(source)).status).toBe(201);
	});

	it('copies when only a parallel Kelas has scores', async () => {
		const parallel = await createParallelSection(lecturer, sectionId);
		await enroll(parallel, 'siswa-1');
		await link(target);
		await link(await createAssignment('group', parallel), parallel);
		await fillWithZero(parallel);
		expect(await count('scores')).toBe(1);
		expect((await copy(source)).status).toBe(201);
	});

	it('copies again once every score is emptied', async () => {
		await link(target);
		await fillWithZero();
		for (let position = 1; position <= GROUPS; position += 1) {
			const path = `assessments/${ASSESSMENT}/scores/siswa-${position}`;
			await onSection('PUT', path, { value: null, groupId: null });
		}
		expect(await count('scores')).toBe(0);
		expect((await copy(source)).status).toBe(201);
	});
});
