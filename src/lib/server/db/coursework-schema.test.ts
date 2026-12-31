import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
	createAccount,
	createFileRow,
	createSampleSection,
	insertRow,
	type Row,
	type TestAccount
} from '../../../../test/setup.ts';

type Usage = 'material' | 'attachment' | 'work of the author' | 'work of the group';

const TIMES = { created_at: 0, updated_at: 0 };

let accounts: Record<'owner' | 'author' | 'member', TestAccount>;
let sectionId: string;
let fileIds: Record<Usage, string>;
let individual: string;
let grouped: string;
let group: string;

async function insert(table: string, row: Row): Promise<string> {
	const id = crypto.randomUUID();
	await insertRow(table, { id, ...row });
	return id;
}

function attachedFile(): Promise<string> {
	return createFileRow(accounts.owner, { state: 'attached' });
}

async function material(): Promise<string> {
	const file_id = await attachedFile();
	await insert('materials', {
		section_id: sectionId,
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

beforeEach(async () => {
	accounts = {
		owner: await createAccount('dosen.satu', 'lecturer'),
		author: await createAccount('0100000', 'student'),
		member: await createAccount('0100001', 'student')
	};
	sectionId = await createSampleSection(accounts.owner);
	individual = await assignment('individual');
	grouped = await assignment('group');
	group = await groupNamed('Kelompok 1');
	await insertRow('assignment_group_members', {
		assignment_id: grouped,
		student_id: accounts.member.id,
		group_id: group
	});
	fileIds = {
		material: await material(),
		attachment: await attachment(),
		'work of the author': await submittedFile(individual, { student_id: accounts.author.id }),
		'work of the group': await submittedFile(grouped, { group_id: group })
	};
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
