import { DrizzleQueryError } from 'drizzle-orm/errors';
import { beforeEach, describe, expect, it } from 'vitest';
import {
	count,
	createAccount,
	createRecord,
	createSampleSection,
	send,
	type TestAccount
} from '../../../test/setup.ts';
import { nameKey, violationOf } from './catalog.ts';

const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const LONGEST_NAME = 100;
const ZERO_WIDTH_SPACE = String.fromCodePoint(0x200b);
const NON_BREAKING_SPACE = String.fromCodePoint(0xa0);
const SIMULTANEOUS = 5;

let lecturer: TestAccount;

function call(method: string, path: string, body?: unknown): Promise<Response> {
	return send(method, path, body, { cookie: lecturer.cookie });
}

async function listed(collection: string): Promise<unknown> {
	const payload = await (await call('GET', `/api/${collection}`)).json<Record<string, unknown>>();
	return payload[collection];
}

function conflict(code: string, fields: unknown[] = []) {
	return { error: expect.objectContaining({ code, status: 409, fields }) as unknown };
}

const TAKEN = (field: string) => conflict('already_exists', [{ field, code: 'taken' }]);

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
});

describe('programs', () => {
	it('are created, listed by name, renamed and deleted', async () => {
		const created = await call('POST', '/api/programs', { name: '  Astronomi ' });
		expect(created.status).toBe(201);
		const { program } = await created.json<{ program: { id: string } }>();
		expect(program).toEqual({ id: expect.any(String) as string, name: 'Astronomi' });
		const archaeologyId = await createRecord('programs', { name: 'arkeologi' }, lecturer);

		const renamed = await call('PATCH', `/api/programs/${archaeologyId}`, { name: 'Arkeologi' });
		expect(renamed.status).toBe(200);
		expect(await renamed.json()).toEqual({ program: { id: archaeologyId, name: 'Arkeologi' } });
		expect(await listed('programs')).toEqual([{ id: archaeologyId, name: 'Arkeologi' }, program]);

		expect((await call('DELETE', `/api/programs/${program.id}`)).status).toBe(204);
		expect(await listed('programs')).toEqual([{ id: archaeologyId, name: 'Arkeologi' }]);
	});

	it.each(['arkeologi', ' ARKEOLOGI ', `Arke${ZERO_WIDTH_SPACE}ologi`, 'ＡＲＫＥＯＬＯＧＩ'])(
		'refuse %j as a twin of "Arkeologi"',
		async (name) => {
			await createRecord('programs', { name: 'Arkeologi' }, lecturer);
			const otherId = await createRecord('programs', { name: 'Astronomi' }, lecturer);

			for (const response of [
				await call('POST', '/api/programs', { name }),
				await call('PATCH', `/api/programs/${otherId}`, { name })
			]) {
				expect(response.status).toBe(409);
				expect(await response.json()).toEqual(TAKEN('name'));
			}
			expect(await count('programs')).toBe(2);
		}
	);

	it('accept one of several identical requests sent at once', async () => {
		const responses = await Promise.all(
			Array.from({ length: SIMULTANEOUS }, () =>
				call('POST', '/api/programs', { name: 'Astronomi' })
			)
		);

		expect(responses.map(({ status }) => status).toSorted()).toEqual([201, 409, 409, 409, 409]);
		expect(await count('programs')).toBe(1);
	});

	it('stay while a section or a course uses them', async () => {
		await createSampleSection(lecturer);
		const [used] = (await listed('programs')) as { id: string }[];
		const programId = await createRecord('programs', { name: 'Astronomi' }, lecturer);
		await createRecord('courses', { name: 'Statistika', programId }, lecturer);

		for (const id of [String(used?.id), programId]) {
			const response = await call('DELETE', `/api/programs/${id}`);
			expect(response.status).toBe(409);
			expect(await response.json()).toEqual(conflict('in_use'));
		}
		expect(await count('programs')).toBe(2);
	});
});

describe('courses', () => {
	it('are shared by every program or belong to one', async () => {
		const programId = await createRecord('programs', { name: 'Arkeologi' }, lecturer);
		const otherId = await createRecord('programs', { name: 'Astronomi' }, lecturer);

		for (const scope of [null, programId, otherId]) {
			const response = await call('POST', '/api/courses', { name: 'Logika', programId: scope });
			expect(response.status).toBe(201);
			expect(await response.json()).toEqual({
				course: { id: expect.any(String) as string, name: 'Logika', programId: scope }
			});
		}
		for (const scope of [null, programId]) {
			const twin = await call('POST', '/api/courses', { name: 'LOGIKA ', programId: scope });
			expect(twin.status).toBe(409);
			expect(await twin.json()).toEqual(TAKEN('name'));
		}
		expect(await listed('courses')).toHaveLength(3);
	});

	it('are renamed, and keep their program', async () => {
		const programId = await createRecord('programs', { name: 'Arkeologi' }, lecturer);
		const id = await createRecord('courses', { name: 'Statistika', programId }, lecturer);

		const renamed = await call('PATCH', `/api/courses/${id}`, {
			name: 'Statistika Dasar',
			programId: null
		});

		expect(await renamed.json()).toEqual({ course: { id, name: 'Statistika Dasar', programId } });
	});

	it('refuse a program that does not exist', async () => {
		const response = await call('POST', '/api/courses', {
			name: 'Statistika',
			programId: MISSING_ID
		});

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			error: { fields: [{ field: 'programId', code: 'not_found' }] }
		});
	});

	it('stay while a section uses them', async () => {
		await createSampleSection(lecturer);
		const [used] = (await listed('courses')) as { id: string }[];
		const unusedId = await createRecord(
			'courses',
			{ name: 'Statistika', programId: null },
			lecturer
		);

		expect((await call('DELETE', `/api/courses/${used?.id}`)).status).toBe(409);
		expect((await call('DELETE', `/api/courses/${unusedId}`)).status).toBe(204);
	});
});

describe('terms', () => {
	it('are created, changed and listed with the newest first', async () => {
		const oldId = await createRecord('terms', { startYear: 2025, parity: 'even' }, lecturer);
		const oddId = await createRecord('terms', { startYear: 2026, parity: 'odd' }, lecturer);
		const evenId = await createRecord('terms', { startYear: 2026, parity: 'even' }, lecturer);

		const changed = await call('PATCH', `/api/terms/${oldId}`, { startYear: 2027, parity: 'odd' });

		expect(await changed.json()).toEqual({ term: { id: oldId, startYear: 2027, parity: 'odd' } });
		expect(await listed('terms')).toEqual([
			{ id: oldId, startYear: 2027, parity: 'odd' },
			{ id: evenId, startYear: 2026, parity: 'even' },
			{ id: oddId, startYear: 2026, parity: 'odd' }
		]);
	});

	it('take one field at a time, even two changes sent at once', async () => {
		const id = await createRecord('terms', { startYear: 2026, parity: 'odd' }, lecturer);
		const change = (body: object) => call('PATCH', `/api/terms/${id}`, body);

		await Promise.all([change({ startYear: 2030 }), change({ parity: 'even' })]);

		expect(await listed('terms')).toEqual([{ id, startYear: 2030, parity: 'even' }]);
	});

	it('refuse a twin, and stay while a section uses them', async () => {
		await createSampleSection(lecturer);
		const [used] = (await listed('terms')) as { id: string }[];
		const otherId = await createRecord('terms', { startYear: 2025, parity: 'odd' }, lecturer);
		const twin = { startYear: 2026, parity: 'odd' };

		for (const response of [
			await call('POST', '/api/terms', twin),
			await call('PATCH', `/api/terms/${otherId}`, twin)
		]) {
			expect(response.status).toBe(409);
			expect(await response.json()).toEqual(TAKEN('startYear'));
		}
		expect((await call('DELETE', `/api/terms/${used?.id}`)).status).toBe(409);
		expect((await call('DELETE', `/api/terms/${otherId}`)).status).toBe(204);
	});
});

describe('the bodies and addresses', () => {
	it.each([
		['programs', null, [{ field: 'name', code: 'required' }]],
		['programs', { name: 7 }, [{ field: 'name', code: 'required' }]],
		['programs', { name: ` ${ZERO_WIDTH_SPACE}\t` }, [{ field: 'name', code: 'required' }]],
		['programs', { name: 'x'.repeat(LONGEST_NAME + 1) }, [{ field: 'name', code: 'too_long' }]],
		[
			'courses',
			{ name: '' },
			[
				{ field: 'name', code: 'required' },
				{ field: 'programId', code: 'invalid' }
			]
		],
		['courses', { name: 'Statistika', programId: 7 }, [{ field: 'programId', code: 'invalid' }]],
		[
			'terms',
			{},
			[
				{ field: 'startYear', code: 'invalid' },
				{ field: 'parity', code: 'invalid' }
			]
		],
		['terms', { startYear: '2026', parity: 'odd' }, [{ field: 'startYear', code: 'invalid' }]],
		['terms', { startYear: 2026.5, parity: 'odd' }, [{ field: 'startYear', code: 'invalid' }]],
		['terms', { startYear: 1999, parity: 'odd' }, [{ field: 'startYear', code: 'invalid' }]],
		['terms', { startYear: 2026, parity: 'short' }, [{ field: 'parity', code: 'invalid' }]]
	])('of %s answer 422 for %j', async (collection, body, fields) => {
		const response = await call('POST', `/api/${collection}`, body);

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({ error: { code: 'validation_failed', fields } });
		expect(await count(collection)).toBe(0);
	});

	it.each([
		['programs', { name: 'Astronomi' }, 'program_not_found'],
		['courses', { name: 'Statistika' }, 'course_not_found'],
		['terms', { startYear: 2026, parity: 'odd' }, 'term_not_found']
	])('of an unknown record in %s answer 404', async (collection, body, code) => {
		for (const response of [
			await call('PATCH', `/api/${collection}/${MISSING_ID}`, body),
			await call('DELETE', `/api/${collection}/${MISSING_ID}`)
		]) {
			expect(response.status).toBe(404);
			expect(await response.json()).toMatchObject({ error: { code } });
		}
	});
});

describe('names that quote a database message', () => {
	const UNIQUE_MESSAGE = 'UNIQUE constraint failed';
	const FOREIGN_KEY_MESSAGE = 'FOREIGN KEY constraint failed';

	it('are still refused as a twin program', async () => {
		await createRecord('programs', { name: FOREIGN_KEY_MESSAGE }, lecturer);

		const twin = await call('POST', '/api/programs', { name: FOREIGN_KEY_MESSAGE });

		expect(twin.status).toBe(409);
		expect(await twin.json()).toEqual(TAKEN('name'));
	});

	it('are still refused as a course of a missing program', async () => {
		const course = { name: UNIQUE_MESSAGE, programId: MISSING_ID };

		const response = await call('POST', '/api/courses', course);

		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			error: { fields: [{ field: 'programId', code: 'not_found' }] }
		});
	});

	it('are still refused as a twin shared course', async () => {
		const course = { name: `Logika ${FOREIGN_KEY_MESSAGE}`, programId: null };
		await createRecord('courses', course, lecturer);

		const twin = await call('POST', '/api/courses', course);

		expect(twin.status).toBe(409);
		expect(await twin.json()).toEqual(TAKEN('name'));
	});
});

describe('nameKey and violationOf', () => {
	it('ignore case, spacing and invisible characters, and nothing else', () => {
		expect(nameKey(`  Ilmu${NON_BREAKING_SPACE} \n Astronomi `)).toBe('ilmu astronomi');
		expect(nameKey('ÉPIK')).toBe('épik');
		expect(nameKey('1A')).not.toBe(nameKey('1 A'));
	});

	it('leave an unrelated failure alone', () => {
		const cause = new Error('D1_ERROR: no such table');
		const failure = new DrizzleQueryError('insert', ['UNIQUE constraint failed'], cause);
		expect(violationOf(failure)).toBeNull();
		expect(violationOf('UNIQUE constraint failed')).toBeNull();
	});
});
