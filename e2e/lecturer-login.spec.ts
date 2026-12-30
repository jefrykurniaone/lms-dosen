import { expect, test, type Page, type Request } from '@playwright/test';
import { issueLecturerLink } from '../scripts/lecturer-link.ts';
import { expectAccessible } from './axe.ts';
import { closeHeader, expectInHeader, headerToggle, openHeader } from './header.ts';

const USERNAME = 'dosen.contoh';
const NAME = 'Dosen Contoh';
const PASSWORD = 'Kopi-Tubruk-2026';
const PASSWORD_KEY = '1523c35e55267a8808fedf63d6747a40bbfdb1660acb981ab9ac22e2806095fb';
const WRONG_PASSWORD = 'Teh-Tawar-2026';
const SIGN_IN_API = '/api/auth/sign-in/username';
const REDEMPTION_API = '/api/setup-link-redemptions';
const LOGIN_FAILED =
	'Username atau password salah, atau akun sedang terkunci. Akun terkunci 15 menit setelah 5 kali salah.';
const LINK_REJECTED =
	'Tautan ini sudah dipakai atau sudah kedaluwarsa. Minta tautan baru kepada pengelola LMS.';
const HOME_HEADING = 'Kelas saya';
const NARROWEST_WIDTH = 320;
const SEVEN_DAYS_S = 7 * 24 * 60 * 60;
const CLOCK_TOLERANCE_S = 120;
const SLOW_ANSWER_MS = 400;

function newLink(baseURL: string | undefined): Promise<string> {
	return issueLecturerLink({
		target: { kind: 'local', persistTo: '.cloudflare/state-e2e' },
		username: USERNAME,
		name: NAME,
		origin: String(baseURL)
	});
}

function recordApiRequests(page: Page): Request[] {
	const requests: Request[] = [];
	page.on('request', (request) => {
		if (request.url().includes('/api/')) requests.push(request);
	});
	return requests;
}

function bodyOf(requests: Request[], path: string): unknown {
	return requests.findLast((request) => request.url().endsWith(path))?.postDataJSON();
}

async function setPassword(page: Page, link: string, password = PASSWORD) {
	await page.goto(link);
	await page.getByLabel('Password baru', { exact: true }).fill(password);
	await page.getByLabel('Ulangi password baru').fill(password);
	await page.getByRole('button', { name: 'Simpan password' }).click();
}

async function signIn(page: Page, password = PASSWORD) {
	await page.getByLabel('Username').fill(USERNAME);
	await page.getByLabel('Password').fill(password);
	await page.getByRole('button', { name: 'Masuk' }).click();
}

async function expectSignedIn(page: Page) {
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(HOME_HEADING);
	await expectInHeader(page, NAME);
}

async function createLecturer(page: Page, baseURL: string | undefined) {
	await setPassword(page, await newLink(baseURL));
	await expect(page).toHaveURL(/\/login$/);
}

test('the setup screen explains a weak or mistyped password', async ({ page, baseURL }) => {
	const requests = recordApiRequests(page);
	await page.goto(await newLink(baseURL));
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Buat password');
	await expect(page).toHaveTitle('Buat password | LMS');
	await expectAccessible(page);
	const password = page.getByLabel('Password baru', { exact: true });
	const confirmation = page.getByLabel('Ulangi password baru');

	await password.focus();
	await page.keyboard.type('12345678');
	await page.keyboard.press('Enter');
	await expect(
		page.getByText('Password ini terlalu mudah ditebak. Pilih yang lain.')
	).toBeVisible();
	await expect(password).toBeFocused();
	await expect(password).toHaveAttribute('aria-invalid', 'true');
	await expectAccessible(page);

	await password.fill(USERNAME);
	await page.keyboard.press('Enter');
	await expect(page.getByText('Password tidak boleh sama dengan username.')).toBeVisible();

	await password.fill(PASSWORD);
	await page.keyboard.press('Tab');
	await page.keyboard.type('Kopi-Tubruk-2025');
	await page.keyboard.press('Enter');
	await expect(page.getByText('Kedua password tidak sama.')).toBeVisible();
	await expect(confirmation).toBeFocused();
	expect(bodyOf(requests, REDEMPTION_API)).toBeUndefined();
});

test('a lecturer sets a password with the link, using the keyboard alone', async ({
	page,
	baseURL
}) => {
	const requests = recordApiRequests(page);
	await page.goto(await newLink(baseURL));
	const password = page.getByLabel('Password baru', { exact: true });
	const confirmation = page.getByLabel('Ulangi password baru');
	await expect(page.getByLabel('Username')).toHaveValue(USERNAME);
	await expect(page.getByLabel('Username')).toHaveAttribute('autocomplete', 'username');
	await expect(password).toHaveAttribute('autocomplete', 'new-password');
	await expect(confirmation).toHaveAttribute('autocomplete', 'new-password');

	await password.focus();
	await page.keyboard.type(PASSWORD);
	await page.keyboard.press('Tab');
	await page.keyboard.type(PASSWORD);
	await page.keyboard.press('Enter');

	await expect(page).toHaveURL(/\/login$/);
	await expect(page.getByText('Password tersimpan. Silakan masuk.')).toBeVisible();
	await expect(page.getByLabel('Username')).toHaveValue(USERNAME);
	expect(bodyOf(requests, REDEMPTION_API)).toEqual({
		token: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
		username: USERNAME,
		passwordKey: PASSWORD_KEY
	});
});

test('a lecturer signs in with the keyboard, and only the key leaves the browser', async ({
	page,
	context,
	baseURL
}) => {
	const requests = recordApiRequests(page);
	await createLecturer(page, baseURL);
	await expect(page).toHaveTitle('Masuk | LMS');
	await expect(page.getByLabel('Username')).toHaveAttribute('autocomplete', 'username');
	await expect(page.getByLabel('Password')).toHaveAttribute('autocomplete', 'current-password');
	await expectAccessible(page);

	await page.getByLabel('Username').fill('  Dosen.Contoh ');
	await page.getByLabel('Password').focus();
	await page.keyboard.type(PASSWORD);
	await page.keyboard.press('Enter');

	await expect(page).toHaveURL(/\/$/);
	await expectSignedIn(page);
	await expect(page).toHaveTitle('Beranda | LMS');
	await expectAccessible(page);
	expect(bodyOf(requests, SIGN_IN_API)).toEqual({ username: USERNAME, passwordKey: PASSWORD_KEY });
	const sent = requests.map((request) => `${request.url()} ${request.postData() ?? ''}`).join('\n');
	expect(sent).toContain(PASSWORD_KEY);
	expect(sent).not.toContain(PASSWORD);

	const [cookie, ...others] = await context.cookies();
	expect(others).toEqual([]);
	expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
	expect(cookie?.name).toMatch(/^__Secure-/);
	const lifetime = Number(cookie?.expires) - Date.now() / 1000;
	expect(Math.abs(lifetime - SEVEN_DAYS_S)).toBeLessThan(CLOCK_TOLERANCE_S);
	expect(await page.evaluate(() => document.cookie)).toBe('');
});

test('a session survives a reload and ends with Keluar', async ({ page, context, baseURL }) => {
	await createLecturer(page, baseURL);
	await signIn(page);
	await expectSignedIn(page);

	await page.reload();
	await expectSignedIn(page);
	await page.goto('/login');
	await expect(page).toHaveURL(/\/$/);

	const controls = await openHeader(page);
	await controls.getByRole('button', { name: 'Keluar' }).focus();
	await page.keyboard.press('Enter');

	await expect(page).toHaveURL(/\/login$/);
	await expect(page.getByRole('button', { name: 'Keluar' })).toHaveCount(0);
	await expect(headerToggle(page)).toHaveCount(0);
	expect(await context.cookies()).toEqual([]);
	await page.goto('/');
	await expect(page).toHaveURL(/\/login$/);
});

test('a failed sign-in is announced and keeps the visitor out', async ({ page, baseURL }) => {
	await createLecturer(page, baseURL);

	await page.getByRole('button', { name: 'Masuk' }).click();
	await expect(page.getByText('Isi password.')).toBeVisible();
	await expect(page.getByLabel('Password')).toBeFocused();
	await expectAccessible(page);

	await signIn(page, WRONG_PASSWORD);

	await expect(page.getByRole('alert')).toHaveText(LOGIN_FAILED);
	await expect(page.getByLabel('Password')).toBeFocused();
	await expect(page.getByLabel('Password')).toHaveValue('');
	await expect(page).toHaveURL(/\/login$/);
	await expectAccessible(page);

	await page.getByLabel('Username').fill('tidak.ada');
	await page.getByLabel('Password').fill(PASSWORD);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('alert')).toHaveText(LOGIN_FAILED);

	await page.getByRole('button', { name: 'English' }).click();
	await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
	await expect(page.getByLabel('Password')).toBeVisible();
});

test('a slow sign-in shows that it is working and is sent once', async ({ page, baseURL }) => {
	await createLecturer(page, baseURL);
	let signInRequests = 0;
	await page.route(`**${SIGN_IN_API}`, async (route) => {
		signInRequests += 1;
		await new Promise((resolve) => setTimeout(resolve, SLOW_ANSWER_MS));
		await route.continue();
	});

	await page.getByLabel('Username').fill(USERNAME);
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByLabel('Password').press('Enter');
	const pending = page.getByRole('button', { name: 'Memeriksa…' });
	await expect(pending).toHaveAttribute('aria-disabled', 'true');
	await expect(page.getByRole('status')).toHaveText('Memeriksa…');
	await pending.click({ force: true });
	await page.getByLabel('Password').press('Enter');

	await expectSignedIn(page);
	expect(signInRequests).toBe(1);
});

test('a link works once, and a broken link explains itself', async ({ page, baseURL }) => {
	const link = await newLink(baseURL);
	await setPassword(page, link);
	await expect(page).toHaveURL(/\/login$/);

	await page.goto('/setup');
	await expect(page.getByText(/^Tautan ini tidak lengkap\./)).toBeVisible();
	await expect(page.getByLabel('Password baru', { exact: true })).toHaveCount(0);
	await expectAccessible(page);

	await setPassword(page, link, 'Kopi-Tubruk-2027');
	await expect(page.getByRole('alert')).toHaveText(LINK_REJECTED);
	await expectAccessible(page);

	await page.goto('/login');
	await signIn(page, 'Kopi-Tubruk-2027');
	await expect(page.getByRole('alert')).toHaveText(LOGIN_FAILED);
	await signIn(page);
	await expectSignedIn(page);
});

test('a new link signs the lecturer out everywhere', async ({ page, baseURL }) => {
	await createLecturer(page, baseURL);
	await signIn(page);
	await expectSignedIn(page);

	await newLink(baseURL);
	await page.reload();

	await expect(page).toHaveURL(/\/login$/);
});

test('the screens fit the narrowest width, and the skip link keeps its padding', async ({
	page,
	baseURL
}) => {
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: 640 });
	const contentWidth = () => page.evaluate(() => document.documentElement.scrollWidth);

	await page.goto(await newLink(baseURL));
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	expect(await contentWidth()).toBe(NARROWEST_WIDTH);

	await setPassword(page, await newLink(baseURL));
	await signIn(page, WRONG_PASSWORD);
	await expect(page.getByRole('alert')).toHaveText(LOGIN_FAILED);
	expect(await contentWidth()).toBe(NARROWEST_WIDTH);

	await signIn(page);
	const header = await openHeader(page);
	await expect(header.getByRole('button', { name: 'Keluar' })).toBeVisible();
	expect(await contentWidth()).toBe(NARROWEST_WIDTH);
	await closeHeader(page);
	expect(await contentWidth()).toBe(NARROWEST_WIDTH);

	const skipLink = page.getByRole('link', { name: 'Langsung ke isi' });
	await skipLink.focus();
	await expect(skipLink).toHaveCSS('padding-left', '16px');
	await expect(skipLink).toHaveCSS('padding-top', '8px');
});
