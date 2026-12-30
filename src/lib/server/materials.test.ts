import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
	count,
	createAccount,
	createFileRow,
	createSampleFile,
	createSampleSection,
	enroll,
	ORIGIN,
	SAMPLE_PDF,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Material = {
	id: string;
	title: string;
	createdAt: string;
	file: { id: string; name: string; format: string; sizeBytes: number };
};

const TITLE_LIMIT = 150;
const MISSING_ID = '00000000-0000-4000-8000-00000000dead';

let lecturer: TestAccount;
let student: TestAccount;
let sectionId: string;

function pathOf(section = sectionId) {
	return `/api/sections/${section}/materials`;
}

function add(body: unknown, account = lecturer, section = sectionId) {
	const headers = { cookie: account.cookie };
	return send('POST', pathOf(section), body, headers);
}

async function addSample(title: string, section = sectionId): Promise<Material> {
	const fileId = await createSampleFile(lecturer, section);
	const response = await add({ title, fileId }, lecturer, section);
	return (await response.json<{ material: Material }>()).material;
}

function open(account: TestAccount | null, path: string) {
	return send('GET', path, undefined, account ? { cookie: account.cookie } : {});
}

async function titles(account = lecturer, section = sectionId): Promise<string[]> {
	const response = await open(account, pathOf(section));
	const { materials } = await response.json<{ materials: Material[] }>();
	return materials.map(({ title }) => title);
}

async function positions(): Promise<number[]> {
	const { results } = await env.DB.prepare('select position from materials order by position').all<{
		position: number;
	}>();
	return results.map(({ position }) => position);
}

async function errorOf(response: Response) {
	const { error } = await response.json<{ error: { code: string; fields: unknown[] } }>();
	return { status: response.status, code: error.code, fields: error.fields };
}

function refused(field: string, code: string) {
	return { status: 422, code: 'validation_failed', fields: [{ field, code }] };
}

async function stateOf(fileId: string) {
	return env.DB.prepare('select state from files where id = ?').bind(fileId).first('state');
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount('90000000001', 'student');
	sectionId = await createSampleSection(lecturer);
	await enroll(sectionId, student.id);
});

describe('POST /api/sections/{sectionId}/materials', () => {
	it('stores the material with its file and marks the file as used', async () => {
		const fileId = await createSampleFile(lecturer, sectionId, { name: 'Bab satu.pdf' });

		const response = await add({ title: '  Pengantar  ', fileId });

		expect(response.status).toBe(201);
		const { material } = await response.json<{ material: Material }>();
		expect(material).toEqual({
			id: expect.any(String) as string,
			title: 'Pengantar',
			createdAt: expect.stringMatching(/Z$/) as string,
			file: { id: fileId, name: 'Bab satu.pdf', format: 'pdf', sizeBytes: SAMPLE_PDF.length }
		});
		expect(await stateOf(fileId)).toBe('attached');
	});

	it('takes a title of 150 characters and no longer one', async () => {
		const fileId = await createSampleFile(lecturer, sectionId);

		const tooLong = await add({ title: 'a'.repeat(TITLE_LIMIT + 1), fileId });
		expect(await errorOf(tooLong)).toEqual(refused('title', 'too_long'));
		expect((await add({ title: 'a'.repeat(TITLE_LIMIT), fileId })).status).toBe(201);
	});

	it.each([undefined, '', '   ', '\u{200B}', 7])('refuses the title %j', async (title) => {
		const fileId = await createSampleFile(lecturer, sectionId);

		expect(await errorOf(await add({ title, fileId }))).toEqual(refused('title', 'required'));
		expect(await count('materials')).toBe(0);
		expect(await stateOf(fileId)).toBe('stored');
	});

	it.each([undefined, '', 7])('refuses the file id %j', async (fileId) => {
		const response = await add({ title: 'Contoh', fileId });

		expect(await errorOf(response)).toEqual(refused('fileId', 'required'));
	});

	it('refuses a body that is not JSON', async () => {
		const response = await send('POST', pathOf(), undefined, { cookie: lecturer.cookie });

		expect((await errorOf(response)).code).toBe('invalid_json');
	});

	it('refuses a file that is missing, of another account or not yet stored', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const fileIds = [
			MISSING_ID,
			await createFileRow(other),
			await createFileRow(lecturer, { state: 'reserved' }),
			await createFileRow(lecturer, { state: 'deleting' })
		];

		for (const fileId of fileIds) {
			const response = await add({ title: 'Contoh', fileId });
			expect(await errorOf(response)).toEqual(refused('fileId', 'unavailable'));
		}
		expect(await count('materials')).toBe(0);
		expect(await stateOf(fileIds[1]!)).toBe('stored');
	});

	it('refuses a file that a material already uses', async () => {
		const { file } = await addSample('Pertama');

		const response = await add({ title: 'Kedua', fileId: file.id });

		expect(await errorOf(response)).toEqual(refused('fileId', 'unavailable'));
		expect(await titles()).toEqual(['Pertama']);
	});

	it('gives a file sent twice at once to one material only', async () => {
		const fileId = await createSampleFile(lecturer, sectionId);

		const answers = await Promise.all([
			add({ title: 'Satu', fileId }),
			add({ title: 'Dua', fileId })
		]);

		expect(answers.map(({ status }) => status).sort()).toEqual([201, 422]);
		expect(await count('materials')).toBe(1);
	});

	it('answers 403 to a student of the Kelas and stores nothing', async () => {
		const fileId = await createSampleFile(student, sectionId);

		const response = await add({ title: 'Contoh', fileId }, student);

		expect((await errorOf(response)).status).toBe(403);
		expect(await count('materials')).toBe(0);
		expect(await stateOf(fileId)).toBe('stored');
	});

	it('answers 404 to another lecturer', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const fileId = await createFileRow(other);

		const response = await add({ title: 'Contoh', fileId }, other);

		expect((await errorOf(response)).code).toBe('section_not_found');
		expect(await count('materials')).toBe(0);
	});

	it('refuses a request from another site', async () => {
		const fileId = await createSampleFile(lecturer, sectionId);
		const headers = { cookie: lecturer.cookie, origin: 'https://elsewhere.example' };

		const response = await send('POST', pathOf(), { title: 'Contoh', fileId }, headers);

		expect((await errorOf(response)).code).toBe('cross_site_request');
		expect(await count('materials')).toBe(0);
	});
});

describe('the order of materials', () => {
	it('puts a new material at the bottom of its own Kelas', async () => {
		const otherSectionId = await createSampleSection(lecturer, '1B');
		await addSample('Satu');
		await addSample('Lain', otherSectionId);
		await addSample('Dua');

		expect(await titles()).toEqual(['Satu', 'Dua']);
		expect(await titles(lecturer, otherSectionId)).toEqual(['Lain']);
		expect(await positions()).toEqual([0, 0, 1]);
	});

	it('follows the stored position, not the time of saving', async () => {
		const first = await addSample('Satu');
		await addSample('Dua');

		await env.DB.prepare('update materials set position = 9 where id = ?').bind(first.id).run();

		expect(await titles()).toEqual(['Dua', 'Satu']);
		await addSample('Tiga');
		expect(await titles()).toEqual(['Dua', 'Satu', 'Tiga']);
	});

	it('gives materials saved at the same moment their own places', async () => {
		const fileIds = [];
		for (let index = 0; index < 4; index += 1) {
			fileIds.push(await createSampleFile(lecturer, sectionId));
		}

		await Promise.all(fileIds.map((fileId) => add({ title: fileId, fileId })));

		expect(await positions()).toEqual([0, 1, 2, 3]);
	});

	it('takes a new order with more ids than a query takes parameters', async () => {
		const fileId = await createFileRow(lecturer, { state: 'attached' });
		await env.DB.prepare(
			`with recursive numbers(n) as (select 0 union all select n + 1 from numbers where n < 119)
			insert into materials select 'id-' || n, ?, 'Materi ' || n, n, ?, 0, 0 from numbers`
		)
			.bind(sectionId, fileId)
			.run();
		const materialIds = Array.from({ length: 120 }, (_, index) => `id-${119 - index}`);
		const path = `/api/sections/${sectionId}/material-order`;
		const response = await send('PUT', path, { materialIds }, { cookie: lecturer.cookie });

		expect(response.status).toBe(200);
		expect((await titles())[0]).toBe('Materi 119');
	});
});

describe('who sees the materials', () => {
	it('shows them and their files to a student of the Kelas', async () => {
		const { file } = await addSample('Pengantar');

		expect(await titles(student)).toEqual(['Pengantar']);
		const download = await open(student, `/api/sections/${sectionId}/files/${file.id}`);
		expect(await download.text()).toBe(SAMPLE_PDF);
	});

	it('answers 404 to a student of another Kelas and to a removed student', async () => {
		const { file } = await addSample('Pengantar');
		const outsider = await createAccount('90000000002', 'student');
		const removed = await createAccount('90000000003', 'student');
		await enroll(await createSampleSection(lecturer, '1B'), outsider.id);
		await enroll(sectionId, removed.id, 'removed');

		for (const account of [outsider, removed]) {
			expect((await open(account, pathOf())).status).toBe(404);
			const download = await open(account, `/api/sections/${sectionId}/files/${file.id}`);
			expect(download.status).toBe(404);
		}
	});

	it('answers 401 without a session', async () => {
		expect((await open(null, pathOf())).status).toBe(401);
	});
});

describe('who may change, reorder and delete materials', () => {
	async function answersTo(materialId: string, account: TestAccount, origin = ORIGIN) {
		const headers = { cookie: account.cookie, origin };
		const path = `${pathOf()}/${materialId}`;
		const order = { materialIds: [materialId] };
		const responses = await Promise.all([
			send('PATCH', path, { title: 'Baru' }, headers),
			send('DELETE', path, undefined, headers),
			send('PUT', `/api/sections/${sectionId}/material-order`, order, headers)
		]);
		return Promise.all(responses.map(errorOf));
	}

	it('refuses a student of the Kelas, another lecturer and another site', async () => {
		const material = await addSample('Pengantar');
		const other = await createAccount('dosen.dua', 'lecturer');
		const thrice = (status: number, code: string) =>
			Array.from({ length: 3 }, () => ({ status, code, fields: [] }));
		expect(await answersTo(material.id, student)).toEqual(thrice(403, 'forbidden'));
		expect(await answersTo(material.id, other)).toEqual(thrice(404, 'section_not_found'));
		const elsewhere = await answersTo(material.id, lecturer, 'https://elsewhere.example');
		expect(elsewhere).toEqual(thrice(403, 'cross_site_request'));
		expect(await titles()).toEqual(['Pengantar']);
		expect(await stateOf(material.file.id)).toBe('attached');
	});
});
