import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
	listOpenSections,
	manageSection,
	openSection,
	requireLecturer,
	type SectionView
} from '#lib/server/access.ts';
import {
	count,
	createAccount,
	createSampleSection,
	enroll,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Persona = 'owner' | 'other lecturer' | 'active' | 'removed' | 'other section' | 'anonymous';

const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const NOBODY: TestAccount = { id: '', cookie: '' };
const SECTION_NOT_FOUND =
	'{"error":{"code":"section_not_found","message":"Section does not exist or is not open to this account","status":404,"fields":[]}}';
const PERSONAS: Persona[] = [
	'owner',
	'other lecturer',
	'active',
	'removed',
	'other section',
	'anonymous'
];
const ANSWERS: [string, Record<Persona, number>][] = [
	['GET', persona(200, 404, 200, 404, 404, 401)],
	['PATCH', persona(200, 404, 403, 404, 404, 401)],
	['DELETE', persona(409, 404, 403, 404, 404, 401)]
];

let sectionId: string;
let otherSectionId: string;
let accounts: Record<Persona, TestAccount>;

function persona(...statuses: number[]): Record<Persona, number> {
	return Object.fromEntries(PERSONAS.map((name, position) => [name, statuses[position]])) as Record<
		Persona,
		number
	>;
}

function call(method: string, path: string, { cookie }: TestAccount, body?: unknown) {
	return send(method, path, body, cookie ? { cookie } : {});
}

function changeSection(method: string, id: string, account: TestAccount) {
	const body = method === 'PATCH' ? { name: '9Z' } : undefined;
	return call(method, `/api/sections/${id}`, account, body);
}

async function exactAnswer(response: Response) {
	return {
		status: response.status,
		body: await response.text(),
		headers: [...response.headers].toSorted()
	};
}

async function listedIds(account: TestAccount): Promise<string[]> {
	const response = await call('GET', '/api/sections', account);
	const { sections } = await response.json<{ sections: { id: string }[] }>();
	return sections.map(({ id }) => id);
}

function headersOf({ cookie }: TestAccount): Headers {
	return new Headers(cookie ? { cookie } : {});
}

beforeEach(async () => {
	const owner = await createAccount('dosen.satu', 'lecturer');
	const otherLecturer = await createAccount('dosen.dua', 'lecturer');
	const active = await createAccount('0100001', 'student');
	const removed = await createAccount('0100002', 'student');
	const elsewhere = await createAccount('0100003', 'student');
	sectionId = await createSampleSection(owner);
	otherSectionId = await createSampleSection(otherLecturer);
	await enroll(sectionId, active.id);
	await enroll(sectionId, removed.id, 'removed');
	await enroll(otherSectionId, elsewhere.id);
	accounts = {
		owner,
		'other lecturer': otherLecturer,
		active,
		removed,
		'other section': elsewhere,
		anonymous: NOBODY
	};
});

describe('a section address', () => {
	it.each(
		ANSWERS.flatMap(([method, expected]) => PERSONAS.map((who) => ({ method, who, expected })))
	)('answers $method from $who with the right status', async ({ method, who, expected }) => {
		const response = await changeSection(method, sectionId, accounts[who]);

		expect(response.status).toBe(expected[who]);
	});

	it.each(['GET', 'PATCH', 'DELETE'])(
		'answers %s for a closed section exactly as for one that does not exist',
		async (method) => {
			for (const who of ['other lecturer', 'removed', 'other section'] as const) {
				const closed = await exactAnswer(await changeSection(method, sectionId, accounts[who]));
				const missing = await exactAnswer(await changeSection(method, MISSING_ID, accounts[who]));

				expect(closed, who).toEqual(missing);
				expect(closed.status).toBe(404);
				expect(closed.body).toBe(SECTION_NOT_FOUND);
			}
		}
	);

	it.each([undefined, 'not json', { name: '' }, { name: 'x'.repeat(500) }])(
		'does not reveal a closed section through the check of the body %j',
		async (body) => {
			const closed = await call('PATCH', `/api/sections/${sectionId}`, accounts.removed, body);
			const missing = await call('PATCH', `/api/sections/${MISSING_ID}`, accounts.removed, body);

			expect(await exactAnswer(closed)).toEqual(await exactAnswer(missing));
			expect(closed.status).toBe(404);
		}
	);

	it('changes nothing for anyone but the owner', async () => {
		for (const who of PERSONAS.filter((name) => name !== 'owner')) {
			await changeSection('PATCH', sectionId, accounts[who]);
			await changeSection('DELETE', sectionId, accounts[who]);
		}

		const name = await env.DB.prepare('select name from sections where id = ?')
			.bind(sectionId)
			.first('name');
		expect(name).toBe('1A');
		expect(await count('sections')).toBe(2);
	});

	it('closes as soon as the enrollment is removed', async () => {
		expect((await changeSection('GET', sectionId, accounts.active)).status).toBe(200);

		await env.DB.prepare(`update enrollments set status = 'removed' where student_id = ?`)
			.bind(accounts.active.id)
			.run();

		expect((await changeSection('GET', sectionId, accounts.active)).status).toBe(404);
	});

	it('gives a student the name and titles of the owner, without the id or username', async () => {
		await env.DB.prepare(
			'update users set name = ?, title_prefix = ?, title_suffix = ? where id = ?'
		)
			.bind('Dosen Contoh', 'Dr.', 'M.Hum.', accounts.owner.id)
			.run();

		const text = await (await changeSection('GET', sectionId, accounts.active)).text();
		const listed = await (await call('GET', '/api/sections', accounts.active)).text();

		const lecturer = { name: 'Dosen Contoh', titlePrefix: 'Dr.', titleSuffix: 'M.Hum.' };
		expect(JSON.parse(text)).toMatchObject({ section: { id: sectionId, name: '1A' } });
		expect((JSON.parse(text) as { section: SectionView }).section.lecturer).toEqual(lecturer);
		expect((JSON.parse(listed) as { sections: SectionView[] }).sections[0]?.lecturer).toEqual(
			lecturer
		);
		for (const answer of [text, listed]) {
			expect(answer).not.toContain(accounts.owner.id);
			expect(answer).not.toContain('dosen.satu');
		}
	});
});

describe('the section list', () => {
	it('holds only the sections that the account may open', async () => {
		expect(await listedIds(accounts.owner)).toEqual([sectionId]);
		expect(await listedIds(accounts['other lecturer'])).toEqual([otherSectionId]);
		expect(await listedIds(accounts.active)).toEqual([sectionId]);
		expect(await listedIds(accounts.removed)).toEqual([]);
		expect(await listedIds(accounts['other section'])).toEqual([otherSectionId]);
		expect((await call('GET', '/api/sections', NOBODY)).status).toBe(401);
	});
});

describe('management addresses', () => {
	const REQUESTS = [
		...['programs', 'courses', 'terms'].flatMap((collection) => [
			`GET /api/${collection}`,
			`POST /api/${collection}`,
			`PATCH /api/${collection}/${MISSING_ID}`,
			`DELETE /api/${collection}/${MISSING_ID}`
		]),
		'POST /api/sections'
	];

	it.each(REQUESTS)('answer %s with 403 for a student and 401 without a session', async (line) => {
		const [method = '', path = ''] = line.split(' ');

		for (const who of ['active', 'removed', 'other section'] as const) {
			const response = await call(method, path, accounts[who]);
			expect(response.status).toBe(403);
			expect(await response.json()).toMatchObject({ error: { code: 'forbidden' } });
		}
		expect((await call(method, path, NOBODY)).status).toBe(401);
	});

	it.each([
		...REQUESTS.filter((line) => !line.startsWith('GET')),
		`PATCH /api/sections/${MISSING_ID}`,
		`DELETE /api/sections/${MISSING_ID}`
	])('refuse %s sent from another site', async (line) => {
		const [method = '', path = ''] = line.split(' ');
		const headers = { cookie: accounts.owner.cookie, origin: 'https://other.example' };

		const response = await send(method, path, undefined, headers);

		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ error: { code: 'cross_site_request' } });
	});
});

describe('the access functions used by later endpoints', () => {
	it('hand over the section together with the user', async () => {
		const access = await openSection(headersOf(accounts.active), sectionId);
		expect(access).toMatchObject({ user: { role: 'student' }, section: { id: sectionId } });

		const managed = await manageSection(headersOf(accounts.owner), sectionId);
		expect(managed).toMatchObject({ user: { role: 'lecturer' }, section: { id: sectionId } });
		expect(await listOpenSections(headersOf(accounts.owner))).toEqual([managed.section]);
	});

	it('refuse with 404 before 403, and with 401 before both', async () => {
		const manage = (who: Persona) => manageSection(headersOf(accounts[who]), sectionId);

		await expect(manage('removed')).rejects.toMatchObject({ code: 'section_not_found' });
		await expect(manage('active')).rejects.toMatchObject({ code: 'forbidden' });
		await expect(manage('anonymous')).rejects.toMatchObject({ code: 'unauthenticated' });
		await expect(requireLecturer(headersOf(accounts.active))).rejects.toMatchObject({
			status: 403
		});
	});
});
