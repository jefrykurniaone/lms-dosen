import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { issueLecturerLink } from '../scripts/lecturer-link.ts';
import { expectAccessible } from './axe.ts';
import { openHeader, useLanguage } from './header.ts';

const SESSION_API = '**/api/auth/get-session';
const SECTIONS_API = '**/api/sections';
const TERM = { id: 'semester-contoh', startYear: 2026, parity: 'odd' };
const TERM_API = `**/api/terms/${TERM.id}`;
const NULL_ANSWER = { contentType: 'application/json', body: 'null' };
const IN_USE = {
	error: { code: 'in_use', message: 'The record is still used', status: 409, fields: [] }
};
const CONFLICT = 409;
const BROWSER_NETWORK_LOG = 'Failed to load resource';
const NARROWEST_WIDTH = 320;
const PASSWORD = 'Kopi-Tubruk-2026';
const NEW_PASSWORD = 'Teh-Tawar-2026';
const UNEXPECTED = 'Terjadi kesalahan. Coba lagi beberapa saat lagi.';
const PASSWORD_KEY = 'a'.repeat(64);
const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const UNUSED_YEAR = 2090;
const USERNAME_HINT = 'Mahasiswa: isi dengan NIM.';
const ENGLISH_USERNAME_HINT = 'Students: enter your student number (NIM).';

const LANGUAGES = [
	{
		language: 'Bahasa Indonesia',
		remove: 'Hapus Ganjil 2026/2027',
		confirm: 'Hapus',
		heading: 'Ganjil 2026/2027 masih dipakai',
		inUse: 'Data ini tidak bisa dihapus karena masih dipakai oleh data lain.',
		listFailed: 'Daftar pemakainya gagal dimuat.'
	},
	{
		language: 'English',
		remove: 'Delete Odd 2026/2027',
		confirm: 'Delete',
		heading: 'Odd 2026/2027 is still in use',
		inUse: 'This cannot be deleted because other data still uses it.',
		listFailed: 'The list of what uses it could not be loaded.'
	}
] as const;

function recordLoggedErrors(page: Page): string[] {
	const logged: string[] = [];
	page.on('console', (message) => {
		const isFromApp = !message.text().startsWith(BROWSER_NETWORK_LOG);
		if (message.type() === 'error' && isFromApp) logged.push(message.text());
	});
	return logged;
}

async function signedInAsLecturer(page: Page) {
	const user = {
		id: 'dosen-contoh',
		username: 'dosen.contoh',
		name: 'Dosen Contoh',
		role: 'lecturer',
		mustChangePassword: false
	};
	await page.route(SESSION_API, (route) => route.fulfill({ json: { user } }));
	await page.route(SECTIONS_API, (route) => route.fulfill({ json: { sections: [] } }));
}

async function showCatalog(page: Page) {
	await signedInAsLecturer(page);
	await page.route('**/api/programs', (route) => route.fulfill({ json: { programs: [] } }));
	await page.route('**/api/courses', (route) => route.fulfill({ json: { courses: [] } }));
	await page.route('**/api/terms', (route) => route.fulfill({ json: { terms: [TERM] } }));
	await page.goto('/catalog');
	await expect(page.getByRole('button', { name: LANGUAGES[0].remove })).toBeVisible();
}

async function deleteTerm(page: Page, { remove, confirm }: (typeof LANGUAGES)[number]) {
	await page.getByRole('button', { name: remove }).click();
	await page.getByRole('dialog').getByRole('button', { name: confirm, exact: true }).click();
}

async function expectInUseWithoutList(page: Page, texts: (typeof LANGUAGES)[number]) {
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('heading')).toHaveText(texts.heading);
	await expect(dialog.getByText(texts.inUse)).toBeVisible();
	await expect(dialog.getByText(texts.listFailed)).toBeVisible();
	await expect(dialog.locator('[id$="-close"]')).toBeFocused();
}

for (const texts of LANGUAGES) {
	test(`a refused removal whose users cannot be listed says both, in ${texts.language}`, async ({
		page
	}) => {
		const logged = recordLoggedErrors(page);
		await showCatalog(page);
		await useLanguage(page, texts.language);
		await page.route(TERM_API, (route) => route.fulfill({ status: CONFLICT, json: IN_USE }));
		await expect(page.getByRole('button', { name: texts.remove })).toBeVisible();
		await page.route(SECTIONS_API, (route) => route.abort());

		await deleteTerm(page, texts);

		await expectInUseWithoutList(page, texts);
		await expectAccessible(page);
		await page.setViewportSize({ width: NARROWEST_WIDTH, height: 640 });
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(NARROWEST_WIDTH);
		expect(logged).toEqual([]);
	});
}

test('a user list that breaks unexpectedly is shown as failed and logged once', async ({
	page
}) => {
	const logged = recordLoggedErrors(page);
	await showCatalog(page);
	await page.route(TERM_API, (route) => route.fulfill({ status: CONFLICT, json: IN_USE }));
	await page.route(SECTIONS_API, (route) => route.fulfill(NULL_ANSWER));

	await deleteTerm(page, LANGUAGES[0]);

	await expectInUseWithoutList(page, LANGUAGES[0]);
	expect(logged).toHaveLength(1);
});

test('a removal that fails unexpectedly is logged once', async ({ page }) => {
	const logged = recordLoggedErrors(page);
	await showCatalog(page);
	await page.route(TERM_API, (route) => route.fulfill({ ...NULL_ANSWER, status: CONFLICT }));

	await deleteTerm(page, LANGUAGES[0]);

	await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(UNEXPECTED);
	expect(logged).toHaveLength(1);
});

test('a password change that fails unexpectedly is logged once', async ({ page }) => {
	const logged = recordLoggedErrors(page);
	await signedInAsLecturer(page);
	await page.route('**/api/password-changes', (route) => route.fulfill(NULL_ANSWER));
	await page.goto('/password');
	await page.getByLabel('Password lama').fill(PASSWORD);
	await page.getByLabel('Password baru', { exact: true }).fill(NEW_PASSWORD);
	await page.getByLabel('Ulangi password baru').fill(NEW_PASSWORD);

	await page.getByRole('button', { name: 'Simpan password' }).click();

	await expect(page.getByRole('alert').filter({ hasText: UNEXPECTED })).toBeVisible();
	expect(logged).toHaveLength(1);
});

test('a session check that fails unexpectedly is logged once', async ({ page }) => {
	const logged = recordLoggedErrors(page);
	await page.route(SESSION_API, (route) => route.fulfill(NULL_ANSWER));

	await page.goto('/');

	await expect(
		page.getByText('Server tidak bisa dihubungi. Muat ulang halaman ini.')
	).toBeVisible();
	expect(logged).toHaveLength(1);
});

test('a sign-out that fails unexpectedly is logged once', async ({ page }) => {
	const logged = recordLoggedErrors(page);
	await signedInAsLecturer(page);
	await page.route('**/api/auth/sign-out', (route) =>
		route.fulfill({ ...NULL_ANSWER, status: CONFLICT })
	);
	await page.goto('/');
	const header = await openHeader(page);

	await header.getByRole('button', { name: 'Keluar' }).click();

	await expect(page.getByText('Gagal keluar. Coba lagi.')).toBeVisible();
	expect(logged).toHaveLength(1);
});

test('the username field tells a student what to enter', async ({ page }) => {
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: 640 });
	const contentWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
	await page.goto('/login');
	const username = page.getByLabel('Username');
	await expect(page.getByText(USERNAME_HINT)).toBeVisible();
	await expect(username).toHaveAccessibleDescription(USERNAME_HINT);
	await expectAccessible(page);

	await page.getByRole('button', { name: 'Masuk' }).click();
	await expect(username).toHaveAccessibleDescription(`Isi username. ${USERNAME_HINT}`);
	await expectAccessible(page);
	expect(await contentWidth()).toBe(NARROWEST_WIDTH);

	await page.getByRole('button', { name: 'English' }).click();
	await expect(username).toHaveAccessibleDescription(ENGLISH_USERNAME_HINT);
	await expectAccessible(page);
	expect(await contentWidth()).toBe(NARROWEST_WIDTH);
});

async function signInByApi(request: APIRequestContext, origin: string) {
	const username = `dosen.${randomUUID().slice(0, 8)}`;
	const target = { kind: 'local' as const, persistTo: '.cloudflare/state-e2e' };
	const link = await issueLecturerLink({ target, username, name: 'Dosen Contoh', origin });
	const token = new URLSearchParams(new URL(link).hash.slice(1)).get('token');
	const credentials = { username, passwordKey: PASSWORD_KEY };
	const headers = { origin };
	await request.post('/api/setup-link-redemptions', {
		data: { token, ...credentials },
		headers
	});
	const session = await request.post('/api/auth/sign-in/username', { data: credentials, headers });
	expect(session.status()).toBe(200);
}

test('a term takes a change of one field and refuses a bad one', async ({ request, baseURL }) => {
	const origin = String(baseURL);
	await signInByApi(request, origin);
	const headers = { origin };
	const create = async (startYear: number, parity: string) => {
		const data = { startYear, parity };
		const answer = await request.post('/api/terms', { data, headers });
		return ((await answer.json()) as { term: { id: string } }).term.id;
	};
	const change = async (termId: string, data: object) => {
		const answer = await request.patch(`/api/terms/${termId}`, { data, headers });
		return { status: answer.status(), body: (await answer.json()) as unknown };
	};
	const refusal = (code: string, fields: object[]) => ({ error: { code, fields } });
	const invalid = (...names: string[]) =>
		refusal(
			'validation_failed',
			names.map((field) => ({ field, code: 'invalid' }))
		);
	const id = await create(UNUSED_YEAR, 'odd');
	const twinId = await create(UNUSED_YEAR + 1, 'even');

	expect(await change(id, { startYear: UNUSED_YEAR + 1 })).toEqual({
		status: 200,
		body: { term: { id, startYear: UNUSED_YEAR + 1, parity: 'odd' } }
	});
	expect(await change(id, { startYear: 1999 })).toMatchObject({ body: invalid('startYear') });
	expect(await change(id, { startYear: null })).toMatchObject({ body: invalid('startYear') });
	expect(await change(id, { parity: 'short' })).toMatchObject({ body: invalid('parity') });
	expect(await change(id, {})).toMatchObject({ body: invalid('startYear', 'parity') });
	expect(await change(id, { parity: 'even' })).toMatchObject({
		status: 409,
		body: refusal('already_exists', [{ field: 'startYear', code: 'taken' }])
	});
	expect(await change(MISSING_ID, { parity: 'even' })).toMatchObject({
		status: 404,
		body: refusal('term_not_found', [])
	});
	const onlyOne = await request.post('/api/terms', { data: { parity: 'odd' }, headers });
	expect(await onlyOne.json()).toMatchObject(invalid('startYear'));

	for (const termId of [id, twinId]) await request.delete(`/api/terms/${termId}`, { headers });
});
