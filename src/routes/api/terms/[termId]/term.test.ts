import { beforeEach, describe, expect, it } from 'vitest';
import {
	count,
	createAccount,
	createRecord,
	send,
	type TestAccount
} from '../../../../../test/setup.ts';

const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const ORIGINAL = { startYear: 2026, parity: 'odd' };
const BOTH_FIELDS = ['startYear', 'parity'];

let lecturer: TestAccount;
let id: string;

function call(method: string, path: string, body?: unknown): Promise<Response> {
	return send(method, path, body, { cookie: lecturer.cookie });
}

function change(body: unknown, termId = id): Promise<Response> {
	return call('PATCH', `/api/terms/${termId}`, body);
}

async function listed(): Promise<unknown> {
	const response = await call('GET', '/api/terms');
	return (await response.json<{ terms: unknown }>()).terms;
}

function invalid(names: string[]) {
	const fields = names.map((field) => ({ field, code: 'invalid' }));
	return { code: 'validation_failed', fields };
}

async function expectRefusal(response: Response, status: number, error: object) {
	expect(response.status).toBe(status);
	expect(await response.json()).toMatchObject({ error });
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	id = await createRecord('terms', ORIGINAL, lecturer);
});

describe('PATCH /api/terms/:termId', () => {
	it.each([
		[{ startYear: 2030 }, { startYear: 2030, parity: 'odd' }],
		[{ parity: 'even' }, { startYear: 2026, parity: 'even' }]
	])('changes only what is sent: %j', async (body, expected) => {
		const response = await change(body);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ term: { id, ...expected } });
		expect(await listed()).toEqual([{ id, ...expected }]);
	});

	it('keeps both of two partial changes sent at once', async () => {
		await Promise.all([change({ startYear: 2030 }), change({ parity: 'even' })]);

		expect(await listed()).toEqual([{ id, startYear: 2030, parity: 'even' }]);
	});

	it.each([
		['an invalid year', { startYear: 1999 }, ['startYear']],
		['a null year', { startYear: null }, ['startYear']],
		['an invalid parity', { parity: 'short' }, ['parity']],
		['a valid year with an invalid parity', { startYear: 2030, parity: 'short' }, ['parity']],
		['an empty change', {}, BOTH_FIELDS],
		['a null body', null, BOTH_FIELDS]
	])('answers 422 to %s and keeps the record', async (_case, body, names) => {
		await expectRefusal(await change(body), 422, invalid(names));
		expect(await listed()).toEqual([{ id, ...ORIGINAL }]);
	});

	it('answers 409 to a change of one field that makes a twin', async () => {
		await createRecord('terms', { startYear: 2026, parity: 'even' }, lecturer);
		const taken = { code: 'already_exists', fields: [{ field: 'startYear', code: 'taken' }] };

		await expectRefusal(await change({ parity: 'even' }), 409, taken);
	});

	it('answers 404 to a change of an unknown record', async () => {
		const response = await change({ parity: 'even' }, MISSING_ID);

		await expectRefusal(response, 404, { code: 'term_not_found', fields: [] });
	});
});

describe('POST /api/terms', () => {
	it('still needs both fields', async () => {
		const response = await call('POST', '/api/terms', { parity: 'odd' });

		await expectRefusal(response, 422, invalid(['startYear']));
		expect(await count('terms')).toBe(1);
	});
});
