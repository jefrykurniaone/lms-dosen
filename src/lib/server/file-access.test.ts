import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
	createAccount,
	createFileRow,
	createSampleSection,
	enroll,
	insertRow,
	SAMPLE_PDF,
	send,
	type Row,
	type TestAccount
} from '../../../test/setup.ts';

type Persona = (typeof PERSONAS)[number];
type Usage = keyof typeof ANSWERS;

const PERSONAS = [
	'owner',
	'other lecturer',
	'student',
	'other section',
	'author',
	'member',
	'other group',
	'moved member',
	'removed author',
	'removed member',
	'anonymous'
] as const;
const FOR_THE_SECTION = [200, 404, 200, 404, 200, 200, 200, 200, 404, 404, 401];
const FOR_THE_LECTURER = [200, 404, 404, 404, 404, 404, 404, 404, 404, 404, 401];
const FOR_NOBODY = [404, 404, 404, 404, 404, 404, 404, 404, 404, 404, 401];
const ANSWERS = {
	material: FOR_THE_SECTION,
	attachment: FOR_THE_SECTION,
	'work of the author': FOR_THE_LECTURER.with(PERSONAS.indexOf('author'), 200),
	'work of the removed author': FOR_THE_LECTURER,
	'work of the group': FOR_THE_LECTURER.with(PERSONAS.indexOf('member'), 200),
	'work of the other group': FOR_THE_LECTURER.with(PERSONAS.indexOf('other group'), 200).with(
		PERSONAS.indexOf('moved member'),
		200
	),
	'material of another section': FOR_NOBODY,
	'unused upload of the author': FOR_NOBODY,
	'released material': FOR_NOBODY
};
const USAGES = Object.keys(ANSWERS) as Usage[];
const STUDENTS = PERSONAS.filter(
	(name) => !['owner', 'other lecturer', 'anonymous'].includes(name)
);
const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const NOT_FOUND =
	'{"error":{"code":"file_not_found","message":"File does not exist or is not open to this account","status":404,"fields":[]}}';
const TIMES = { created_at: 0, updated_at: 0 };

let accounts: Record<Persona, TestAccount>;
let sectionId: string;
let otherSectionId: string;
let fileIds: Record<Usage, string>;
let individual: string;
let grouped: string;
let group: string;
let otherGroup: string;

async function insert(table: string, row: Row): Promise<string> {
	const id = crypto.randomUUID();
	await insertRow(table, { id, ...row });
	return id;
}

async function attachedFile(change = {}): Promise<string> {
	const id = await createFileRow(accounts.owner, { state: 'attached', ...change });
	await env.FILES.put(id, SAMPLE_PDF);
	return id;
}

async function material(section = sectionId, change = {}): Promise<string> {
	const file_id = await attachedFile(change);
	await insert('materials', {
		section_id: section,
		title: 'Modul',
		position: 0,
		file_id,
		...TIMES
	});
	return file_id;
}

function assignment(kind: string): Promise<string> {
	return insert('assignments', {
		section_id: sectionId,
		title: 'Tugas',
		instructions: '',
		kind,
		due_at: 0,
		...TIMES
	});
}

function groupNamed(name: string): Promise<string> {
	return insert('assignment_groups', { assignment_id: grouped, name, name_key: name, ...TIMES });
}

function submit(assignment_id: string, owner: { student_id: string } | { group_id: string }) {
	const submitted_by = accounts.author.id;
	return insert('submissions', {
		assignment_id,
		...owner,
		submitted_by,
		submitted_at: 0,
		revision: 1
	});
}

async function submittedFile(...work: Parameters<typeof submit>): Promise<string> {
	const file_id = await attachedFile();
	const submission_id = await submit(...work);
	await insertRow('submission_items', { submission_id, position: 0, file_id });
	return file_id;
}

async function attachment(): Promise<string> {
	const file_id = await attachedFile();
	await insertRow('assignment_attachments', { assignment_id: individual, position: 0, file_id });
	return file_id;
}

async function join(who: Persona, group_id: string): Promise<void> {
	const student_id = accounts[who].id;
	await insertRow('assignment_group_members', { assignment_id: grouped, student_id, group_id });
}

function open(who: Persona, fileId: string): Promise<Response> {
	const { cookie } = accounts[who];
	const path = `/api/sections/${sectionId}/files/${fileId}`;
	return send('GET', path, undefined, cookie ? { cookie } : {});
}

async function createAccounts(): Promise<void> {
	accounts = Object.fromEntries(PERSONAS.map((name) => [name, { id: '', cookie: '' }])) as never;
	accounts.owner = await createAccount('dosen.satu', 'lecturer');
	accounts['other lecturer'] = await createAccount('dosen.dua', 'lecturer');
	for (const [position, name] of STUDENTS.entries()) {
		accounts[name] = await createAccount(`010000${position}`, 'student');
	}
	sectionId = await createSampleSection(accounts.owner);
	otherSectionId = await createSampleSection(accounts['other lecturer']);
	for (const name of STUDENTS) {
		const section = name === 'other section' ? otherSectionId : sectionId;
		const status = name.startsWith('removed') ? 'removed' : 'active';
		await enroll(section, accounts[name].id, status);
	}
}

beforeEach(async () => {
	await createAccounts();
	individual = await assignment('individual');
	grouped = await assignment('group');
	group = await groupNamed('Kelompok 1');
	otherGroup = await groupNamed('Kelompok 2');
	for (const name of ['member', 'moved member', 'removed member'] as const) await join(name, group);
	await join('other group', otherGroup);
	fileIds = {
		material: await material(),
		attachment: await attachment(),
		'work of the author': await submittedFile(individual, { student_id: accounts.author.id }),
		'work of the removed author': await submittedFile(individual, {
			student_id: accounts['removed author'].id
		}),
		'work of the group': await submittedFile(grouped, { group_id: group }),
		'work of the other group': await submittedFile(grouped, { group_id: otherGroup }),
		'material of another section': await material(otherSectionId),
		'unused upload of the author': await attachedFile({
			state: 'stored',
			uploaded_by: accounts.author.id
		}),
		'released material': await material(sectionId, { state: 'deleting' })
	};
	await env.DB.prepare('update assignment_group_members set group_id = ? where student_id = ?')
		.bind(otherGroup, accounts['moved member'].id)
		.run();
});

describe('a file address', () => {
	it.each(USAGES)('of the %s is open to its readers only', async (usage) => {
		const answers = PERSONAS.map(async (who) => {
			const response = await open(who, fileIds[usage]);
			await response.arrayBuffer();
			return [who, response.status];
		});

		const expected = PERSONAS.map((who, position) => [who, ANSWERS[usage][position]]);
		expect(await Promise.all(answers)).toEqual(expected);
	});

	it('answers for a closed file exactly as for one that does not exist', async () => {
		for (const fileId of [fileIds['work of the group'], fileIds['unused upload of the author']]) {
			const closed = await open('author', fileId);
			const missing = await open('author', MISSING_ID);

			expect([...closed.headers]).toEqual([...missing.headers]);
			expect(await closed.text()).toBe(NOT_FOUND);
			expect(await missing.text()).toBe(NOT_FOUND);
		}
	});

	it('gives the file as a private download under its own name', async () => {
		const name = `Modul "1" – 100% 'ā'.docx`;
		const fileId = await material(sectionId, { name, format: 'docx' });

		const response = await open('student', fileId);

		expect(Object.fromEntries(response.headers)).toMatchObject({
			'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
			'content-length': String(SAMPLE_PDF.length),
			'content-disposition': `attachment; filename="Modul _1_ _ 100_ '_'.docx"; filename*=UTF-8''Modul%20%221%22%20%E2%80%93%20100%25%20%27%C4%81%27.docx`,
			'cache-control': 'private, no-store',
			'x-content-type-options': 'nosniff'
		});
		expect(new TextDecoder().decode(await response.arrayBuffer())).toBe(SAMPLE_PDF);
	});

	it('says that a file is missing when R2 no longer holds it', async () => {
		await env.FILES.delete(fileIds.material);

		const response = await open('student', fileIds.material);

		expect(response.status).toBe(404);
		expect(await response.json()).toMatchObject({ error: { code: 'file_missing' } });
	});
});

describe('the coursework tables', () => {
	it('refuse rows that break a rule', async () => {
		const student_id = accounts.author.id;
		const file_id = await createFileRow(accounts.owner);
		const owner = {
			assignment_id: individual,
			submitted_by: student_id,
			submitted_at: 0,
			revision: 1
		};
		const used = fileIds['work of the author'];
		const submission_id = await submit(await assignment('individual'), { student_id });
		const newGroup = await groupNamed('Kelompok 3');
		const refused: [string, Row, string][] = [
			['submissions', { ...owner, id: '1' }, 'CHECK'],
			['submissions', { ...owner, id: '1', student_id, group_id: group }, 'CHECK'],
			['submissions', { ...owner, id: '1', student_id }, 'UNIQUE'],
			['submissions', { ...owner, id: '1', assignment_id: grouped, group_id: group }, 'UNIQUE'],
			['submissions', { ...owner, id: '1', group_id: newGroup }, 'FOREIGN KEY'],
			['submission_items', { submission_id, position: 0 }, 'CHECK'],
			['submission_items', { submission_id, position: 0, file_id, url: 'x' }, 'CHECK'],
			['submission_items', { submission_id, position: 3, url: 'x' }, 'CHECK'],
			['submission_items', { submission_id, position: 0, file_id: used }, 'UNIQUE'],
			['assignment_attachments', { assignment_id: grouped, position: 3, file_id }, 'CHECK'],
			['assignment_attachments', { assignment_id: individual, position: 0, file_id }, 'UNIQUE'],
			[
				'assignment_group_members',
				{ assignment_id: individual, student_id, group_id: group },
				'FOREIGN KEY'
			]
		];

		for (const [table, row, constraint] of refused) {
			await expect(insertRow(table, row)).rejects.toThrow(`${constraint} constraint failed`);
		}
		const changes: Row[] = [{ size_bytes: 0 }, { state: 'open' }, { format: 'zip' }];
		for (const change of changes) {
			await expect(createFileRow(accounts.owner, change)).rejects.toThrow('CHECK');
		}
	});

	it('delete members with their group and items with their submission, and nothing else', async () => {
		const run = (query: string, id: string) => env.DB.prepare(query).bind(id).run();
		const rowsOf = (table: string, column: string, id: string) =>
			env.DB.prepare(`select count(*) as total from ${table} where ${column} = ?`)
				.bind(id)
				.first('total');

		for (const [table, id] of [
			['assignment_groups', group],
			['assignments', individual],
			['assignments', grouped],
			['files', fileIds.material],
			['files', fileIds.attachment],
			['files', fileIds['work of the author']]
		] as const) {
			await expect(run(`delete from ${table} where id = ?`, id)).rejects.toThrow('FOREIGN KEY');
		}
		await run('delete from submissions where group_id = ?', group);
		await run('delete from assignment_groups where id = ?', group);

		expect(await rowsOf('submission_items', 'file_id', fileIds['work of the group'])).toBe(0);
		expect(await rowsOf('assignment_group_members', 'group_id', group)).toBe(0);
		expect(await rowsOf('files', 'id', fileIds['work of the group'])).toBe(1);
	});
});
