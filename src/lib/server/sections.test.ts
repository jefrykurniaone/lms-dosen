import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
	count,
	createAccount,
	createFileRow,
	createRecord,
	enroll,
	insertRow,
	send,
	type Row,
	type TestAccount
} from '../../../test/setup.ts';

type Parts = { courseId: string; programId: string; termId: string };

const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const SIMULTANEOUS = 5;
const RACES = 8;
const TAKEN = {
	error: {
		code: 'already_exists',
		message: 'The same record already exists',
		status: 409,
		fields: [{ field: 'name', code: 'taken' }]
	}
};

let lecturer: TestAccount;
let parts: Parts;

function call(method: string, path: string, body?: unknown, account = lecturer) {
	return send(method, path, body, { cookie: account.cookie });
}

function create(change: Record<string, unknown> = {}, account = lecturer) {
	return call('POST', '/api/sections', { ...parts, name: '1A', ...change }, account);
}

async function createdId(change: Record<string, unknown> = {}): Promise<string> {
	const { section } = await (await create(change)).json<{ section: { id: string } }>();
	return section.id;
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	parts = {
		courseId: await createRecord('courses', { name: 'Logika', programId: null }, lecturer),
		programId: await createRecord('programs', { name: 'Arkeologi' }, lecturer),
		termId: await createRecord('terms', { startYear: 2026, parity: 'odd' }, lecturer)
	};
});

describe('POST /api/sections', () => {
	it('creates a section that belongs to the signed-in lecturer', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');

		const response = await create({ name: ' 1A ', lecturerId: other.id });

		expect(response.status).toBe(201);
		const { section } = await response.json<{ section: { id: string } }>();
		expect(section).toEqual({
			id: expect.any(String) as string,
			name: '1A',
			course: { id: parts.courseId, name: 'Logika' },
			program: { id: parts.programId, name: 'Arkeologi' },
			term: { id: parts.termId, startYear: 2026, parity: 'odd' },
			lecturer: { name: 'Nama dosen.satu', titlePrefix: null, titleSuffix: null }
		});
		expect(await (await call('GET', `/api/sections/${section.id}`)).json()).toEqual({ section });
		expect((await call('GET', `/api/sections/${section.id}`, undefined, other)).status).toBe(404);
	});

	it('refuses a twin, whatever its letter case and spacing', async () => {
		await create();

		for (const name of ['1A', '1a', ' 1a ']) {
			const response = await create({ name });
			expect(response.status).toBe(409);
			expect(await response.json()).toEqual(TAKEN);
		}
		expect(await count('sections')).toBe(1);
	});

	it('accepts the same name for another course, program, term or lecturer', async () => {
		await create();
		const other = await createAccount('dosen.dua', 'lecturer');
		const courseId = await createRecord(
			'courses',
			{ name: 'Statistika', programId: null },
			lecturer
		);
		const programId = await createRecord('programs', { name: 'Astronomi' }, lecturer);
		const termId = await createRecord('terms', { startYear: 2026, parity: 'even' }, lecturer);

		for (const change of [{ courseId }, { programId }, { termId }]) {
			expect((await create(change)).status).toBe(201);
		}
		expect((await create({}, other)).status).toBe(201);
		expect(await count('sections')).toBe(5);
	});

	it('lets one of several identical requests sent at once through', async () => {
		const names = ['1A', '1a', ' 1A', '1A ', ' 1a '];
		expect(names).toHaveLength(SIMULTANEOUS);

		const responses = await Promise.all(names.map((name) => create({ name })));

		expect(responses.map(({ status }) => status).toSorted()).toEqual([201, 409, 409, 409, 409]);
		expect(await count('sections')).toBe(1);
	});

	it('is refused a twin by the database itself', async () => {
		const id = await createdId();
		const copy = env.DB.prepare(
			`insert into sections select ?, lecturer_id, course_id, program_id, term_id, 'other', name_key, 0, 0 from sections where id = ?`
		).bind(crypto.randomUUID(), id);

		await expect(copy.run()).rejects.toThrow('UNIQUE constraint failed');
	});

	it('keeps a course of one program inside that program', async () => {
		const otherId = await createRecord('programs', { name: 'Astronomi' }, lecturer);
		const courseId = await createRecord(
			'courses',
			{ name: 'Statistika', programId: otherId },
			lecturer
		);

		const response = await create({ courseId });

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			error: { fields: [{ field: 'programId', code: 'course_of_other_program' }] }
		});
		expect((await create({ courseId, programId: otherId })).status).toBe(201);
	});

	it.each([
		[{ courseId: MISSING_ID }, [{ field: 'courseId', code: 'not_found' }]],
		[
			{ programId: MISSING_ID, termId: MISSING_ID },
			[
				{ field: 'programId', code: 'not_found' },
				{ field: 'termId', code: 'not_found' }
			]
		],
		[
			{ courseId: 7, programId: null, name: '' },
			[
				{ field: 'courseId', code: 'invalid' },
				{ field: 'programId', code: 'invalid' },
				{ field: 'name', code: 'required' }
			]
		],
		[{ name: 'x'.repeat(31) }, [{ field: 'name', code: 'too_long' }]]
	])('answers 422 for %j', async (change, fields) => {
		const response = await create(change);

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({ error: { code: 'validation_failed', fields } });
		expect(await count('sections')).toBe(0);
	});
});

describe('a deletion that meets a new section', () => {
	it.each(['programs', 'courses', 'terms'])('never leaves a section without %s', async (kind) => {
		const field = { programs: 'programId', courses: 'courseId', terms: 'termId' }[kind];
		const bodies: Record<string, (turn: number) => unknown> = {
			programs: (turn) => ({ name: `Prodi ${turn}` }),
			courses: (turn) => ({ name: `Kuliah ${turn}`, programId: null }),
			terms: (turn) => ({ startYear: 2030 + turn, parity: 'odd' })
		};

		for (let turn = 0; turn < RACES; turn += 1) {
			const id = await createRecord(kind, bodies[kind]?.(turn), lecturer);
			const [created, deleted] = await Promise.all([
				create({ [String(field)]: id }),
				call('DELETE', `/api/${kind}/${id}`)
			]);

			expect([
				[201, 409],
				[422, 204]
			]).toContainEqual([created.status, deleted.status]);
		}
		const { results } = await env.DB.prepare('pragma foreign_key_check').all();
		expect(results).toEqual([]);
	});
});

describe('PATCH and DELETE /api/sections/:id', () => {
	it('rename a section, and refuse the name of its twin', async () => {
		const id = await createdId();
		await create({ name: '1B' });

		const renamed = await call('PATCH', `/api/sections/${id}`, { name: ' 2A ' });
		expect(renamed.status).toBe(200);
		expect(await renamed.json()).toMatchObject({
			section: { id, name: '2A', course: { name: 'Logika' } }
		});

		const twin = await call('PATCH', `/api/sections/${id}`, { name: '1b' });
		expect(twin.status).toBe(409);
		expect(await twin.json()).toEqual(TAKEN);
		expect((await call('PATCH', `/api/sections/${id}`, { name: ' ' })).status).toBe(422);
		expect((await call('PATCH', `/api/sections/${id}`, { name: '2a' })).status).toBe(200);
	});

	it('delete an empty section, and keep one that has ever had a student', async () => {
		const emptyId = await createdId();
		const usedId = await createdId({ name: '1B' });
		const student = await createAccount('0100001', 'student');
		await enroll(usedId, student.id, 'removed');

		expect((await call('DELETE', `/api/sections/${emptyId}`)).status).toBe(204);
		expect((await call('GET', `/api/sections/${emptyId}`)).status).toBe(404);
		const refused = await call('DELETE', `/api/sections/${usedId}`);
		expect(refused.status).toBe(409);
		expect(await refused.json()).toMatchObject({ error: { code: 'in_use' } });
		expect(await count('sections')).toBe(1);
	});

	it.each(['materials', 'assignments'])('keep a section that has %s', async (table) => {
		const id = await createdId();
		const row = { id: MISSING_ID, section_id: id, title: 'Modul', created_at: 0, updated_at: 0 };
		const parts: Record<string, Row> = {
			materials: { position: 0, file_id: await createFileRow(lecturer) },
			assignments: { instructions: '', kind: 'group', due_at: 0 }
		};
		await insertRow(table, { ...row, ...parts[table] });

		const refused = await call('DELETE', `/api/sections/${id}`);

		expect(refused.status).toBe(409);
		expect(await refused.json()).toMatchObject({ error: { code: 'in_use' } });
		expect(await count('sections')).toBe(1);
	});
});
