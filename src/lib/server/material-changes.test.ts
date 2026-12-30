import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createAccount,
	createFileRow,
	createSampleFile,
	createSampleSection,
	SAMPLE_PDF,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Material = {
	id: string;
	title: string;
	file: { id: string; sizeBytes: number };
};

const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const LONGER_PDF = `${SAMPLE_PDF} yang lebih panjang`;

let lecturer: TestAccount;
let sectionId: string;

function call(method: string, path: string, body?: unknown) {
	return send(method, path, body, { cookie: lecturer.cookie });
}

function pathOf(materialId: string, section = sectionId) {
	return `/api/sections/${section}/materials/${materialId}`;
}

function change(id: string, body: unknown) {
	return call('PATCH', pathOf(id), body);
}

function remove(id: string) {
	return call('DELETE', pathOf(id));
}

function reorder(materialIds: unknown, section = sectionId) {
	return call('PUT', `/api/sections/${section}/material-order`, { materialIds });
}

async function addSample(title: string, section = sectionId): Promise<Material> {
	const fileId = await createSampleFile(lecturer, section);
	const body = { title, fileId };
	const response = await call('POST', `/api/sections/${section}/materials`, body);
	return (await response.json<{ material: Material }>()).material;
}

async function listed(section = sectionId): Promise<Material[]> {
	const response = await call('GET', `/api/sections/${section}/materials`);
	return (await response.json<{ materials: Material[] }>()).materials;
}

async function titles(section = sectionId) {
	return (await listed(section)).map(({ title }) => title);
}

async function positions() {
	const ordered = 'select position from materials where section_id = ? order by position';
	return (await env.DB.prepare(ordered).bind(sectionId).raw<number[]>()).flat();
}

function download(fileId: string) {
	return call('GET', `/api/sections/${sectionId}/files/${fileId}`);
}

async function errorOf(response: Response) {
	const { error } = await response.json<{ error: { code: string; fields: unknown[] } }>();
	return { status: response.status, code: error.code, fields: error.fields };
}

const refused = (field: string, code: string) =>
	({ status: 422, code: 'validation_failed', fields: [{ field, code }] }) as const;

const NOT_FOUND = { status: 404, code: 'material_not_found', fields: [] };
const LIST_CHANGED = { status: 409, code: 'material_list_changed', fields: [] };

function stateOf(fileId: string) {
	return env.DB.prepare('select state from files where id = ?').bind(fileId).first('state');
}

function usedBytes() {
	return env.DB.prepare('select sum(size_bytes) as total from files').first<number>('total');
}

async function storedKeys() {
	const { objects } = await env.FILES.list();
	return objects.map(({ key }) => key).sort();
}

async function expectUntouched(material: Material) {
	expect(await listed()).toEqual([material]);
	expect(await stateOf(material.file.id)).toBe('attached');
	expect(await (await download(material.file.id)).text()).toBe(SAMPLE_PDF);
}

beforeEach(async () => {
	vi.restoreAllMocks();
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
});

describe('PATCH /api/sections/{sectionId}/materials/{materialId}', () => {
	it('renames a material and keeps its file and place', async () => {
		const first = await addSample('Satu');
		const second = await addSample('Dua');

		const response = await change(first.id, { title: '  Pengantar  ' });

		expect(response.status).toBe(200);
		const { material } = await response.json<{ material: Material }>();
		expect(material).toEqual({ ...first, title: 'Pengantar' });
		expect(await listed()).toEqual([material, second]);
	});

	it('replaces the file, closes the old one and gives its space back', async () => {
		const first = await addSample('Satu');
		const second = await addSample('Dua');
		const before = await usedBytes();
		const fileId = await createSampleFile(lecturer, sectionId, { content: LONGER_PDF });

		const response = await change(first.id, { fileId });

		const { material } = await response.json<{ material: Material }>();
		const file = { ...first.file, id: fileId, sizeBytes: LONGER_PDF.length };
		expect(material).toEqual({ ...first, file });
		expect(await listed()).toEqual([material, second]);
		expect((await download(first.file.id)).status).toBe(404);
		expect(await (await download(fileId)).text()).toBe(LONGER_PDF);
		expect(await usedBytes()).toBe(before! + LONGER_PDF.length - SAMPLE_PDF.length);
		expect(await storedKeys()).toEqual([fileId, second.file.id].sort());
	});

	it('changes nothing for a new file that is missing, foreign, unstored or used', async () => {
		const material = await addSample('Satu');
		const foreign = await createFileRow(await createAccount('dosen.dua', 'lecturer'));
		const fileIds = [
			MISSING_ID,
			foreign,
			await createFileRow(lecturer, { state: 'reserved' }),
			await createFileRow(lecturer, { state: 'deleting' }),
			material.file.id
		];

		for (const fileId of fileIds) {
			const response = await change(material.id, { title: 'Baru', fileId });
			expect(await errorOf(response)).toEqual(refused('fileId', 'unavailable'));
			await expectUntouched(material);
		}
		expect(await stateOf(foreign)).toBe('stored');
	});

	it.each([
		['releasing the old file', "update of state on files when new.state = 'deleting'"],
		['pointing at the new file', 'update on materials'],
		['taking the new file', "update of state on files when new.state = 'attached'"]
	])('keeps the old file open when %s fails', async (_step, event) => {
		const material = await addSample('Satu');
		const fileId = await createSampleFile(lecturer, sectionId);
		await env.DB.prepare(
			`create trigger refuse_step before ${event} begin select raise(abort, 'refused'); end`
		).run();
		vi.spyOn(console, 'error').mockImplementation(() => undefined);

		const response = await change(material.id, { title: 'Baru', fileId });

		expect(response.status).toBe(500);
		await expectUntouched(material);
		expect(await stateOf(fileId)).toBe('stored');
	});

	it('takes a new title and file together, but no bad title or file id', async () => {
		const material = await addSample('Satu');
		const bodies = [
			[{ title: ' ' }, 'title', 'required'],
			[{ title: 'a'.repeat(151) }, 'title', 'too_long'],
			[{ title: 'Baru', fileId: '' }, 'fileId', 'required'],
			[{ title: 'Baru', fileId: null }, 'fileId', 'required']
		] as const;

		for (const [body, field, code] of bodies) {
			expect(await errorOf(await change(material.id, body))).toEqual(refused(field, code));
		}
		await expectUntouched(material);

		const fileId = await createSampleFile(lecturer, sectionId);
		expect((await change(material.id, { title: 'Baru', fileId })).status).toBe(200);
		expect(await listed()).toMatchObject([{ title: 'Baru', file: { id: fileId } }]);
	});
});

it('removes the row, the file and the stored object of a deleted material', async () => {
	const first = await addSample('Satu');
	const second = await addSample('Dua');

	const response = await remove(first.id);

	expect(response.status).toBe(204);
	expect(await listed()).toEqual([second]);
	expect((await download(first.file.id)).status).toBe(404);
	expect(await stateOf(first.file.id)).toBeNull();
	expect(await storedKeys()).toEqual([second.file.id]);
});

it('answers material_not_found for a material that the Kelas does not have', async () => {
	const otherSectionId = await createSampleSection(lecturer, '1B');
	const elsewhere = await addSample('Lain', otherSectionId);
	const fileId = await createSampleFile(lecturer, sectionId);

	for (const id of [MISSING_ID, elsewhere.id]) {
		for (const answer of [change(id, { title: 'Baru' }), change(id, { fileId }), remove(id)]) {
			expect(await errorOf(await answer)).toEqual(NOT_FOUND);
		}
	}
	expect(await listed(otherSectionId)).toEqual([elsewhere]);
	expect(await stateOf(elsewhere.file.id)).toBe('attached');
	expect(await stateOf(fileId)).toBe('stored');
});

describe('PUT /api/sections/{sectionId}/material-order', () => {
	let ids: string[];

	beforeEach(async () => {
		ids = [];
		for (const title of ['Satu', 'Dua', 'Tiga']) ids.push((await addSample(title)).id);
	});

	it('stores the sent order and answers the list', async () => {
		const [first, second, third] = ids;

		const response = await reorder([third, first, second]);

		expect(response.status).toBe(200);
		const { materials } = await response.json<{ materials: Material[] }>();
		expect(materials.map(({ title }) => title)).toEqual(['Tiga', 'Satu', 'Dua']);
		expect(await listed()).toEqual(materials);
		expect(await positions()).toEqual([0, 1, 2]);
	});

	it('refuses a list that is not exactly the materials of the Kelas', async () => {
		const [first, second, third] = ids;
		const elsewhere = await addSample('Lain', await createSampleSection(lecturer, '1B'));
		const lists = [
			[],
			[third, first],
			[third, first, first],
			[third, second, first, first],
			[third, second, MISSING_ID],
			[third, second, elsewhere.id],
			[third, second, first, elsewhere.id]
		];

		for (const list of lists) {
			expect(await errorOf(await reorder(list))).toEqual(LIST_CHANGED);
		}
		expect(await titles()).toEqual(['Satu', 'Dua', 'Tiga']);
		expect(await positions()).toEqual([0, 1, 2]);
		const empty = await reorder([], await createSampleSection(lecturer, '1C'));
		expect(await empty.json()).toEqual({ materials: [] });
	});

	it.each([undefined, 'abc', [1, 2], [null]])('refuses the ids %j', async (materialIds) => {
		expect(await errorOf(await reorder(materialIds))).toEqual(refused('materialIds', 'invalid'));
	});

	it('neither loses nor doubles a material when two tabs reorder at once', async () => {
		const [first, second, third] = ids;
		const orders = [
			[third, first, second],
			[second, third, first]
		];

		const answers = await Promise.all(orders.map((order) => reorder(order)));

		expect(answers.map(({ status }) => status)).toEqual([200, 200]);
		expect(orders).toContainEqual((await listed()).map(({ id }) => id));
		expect(await positions()).toEqual([0, 1, 2]);
	});

	it('writes nothing when a material appears after the request was checked', async () => {
		const fileId = await createFileRow(lecturer, { state: 'attached' });
		const prepare = env.DB.prepare.bind(env.DB);
		const insert = prepare('insert into materials values (?, ?, ?, 7, ?, 0, 0)');
		const added: Promise<unknown>[] = [];
		vi.spyOn(env.DB, 'prepare').mockImplementation((query) => {
			if (query.startsWith('update "materials"') && added.length === 0) {
				added.push(insert.bind('materi-baru', sectionId, 'Empat', fileId).run());
			}
			return prepare(query);
		});

		const response = await reorder([...ids].reverse());
		expect(await errorOf(response)).toEqual(LIST_CHANGED);
		expect(added).toHaveLength(1);
		expect(await titles()).toEqual(['Satu', 'Dua', 'Tiga', 'Empat']);
	});
});
