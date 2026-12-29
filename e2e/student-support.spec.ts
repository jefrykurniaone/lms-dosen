import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { cfArguments, issueLecturerLink, type LinkTarget } from '../scripts/lecturer-link.ts';
import { derivePasswordKey } from '../src/lib/password-key.ts';
import { expectAccessible } from './axe.ts';
import { useLanguage } from './header.ts';

const TARGET: LinkTarget = { kind: 'local', persistTo: '.cloudflare/state-e2e' };
const LECTURER_PASSWORD = 'Kopi-Tubruk-2026';
const INITIAL_PASSWORD = 'Awal-Sekali-2026';
const NEW_PASSWORD = 'Teh-Melati-2026';
const STUDENT_NUMBER = '00012345';
const STUDENT_NAME = 'Mahasiswa Contoh 1';
const CLASSMATE = { studentNumber: '000123460099', name: 'Mahasiswa Contoh 2' };
const RESET = 'Reset password';
const REMOVE = 'Keluarkan';
const REACTIVATE = 'Aktifkan kembali';
const BACK = 'Kembali';
const NAMED = `${STUDENT_NAME} (${STUDENT_NUMBER})`;
const NARROWEST_WIDTH = 320;
const GENERATED_PASSWORD = /^[A-Za-z0-9]{12}$/;

function runSql(...sql: string[]) {
	const statements = sql.map((statement) => ({ sql: statement, params: [] }));
	execFileSync('node_modules/.bin/cf', cfArguments(TARGET, statements), { stdio: 'pipe' });
}

async function post(request: APIRequestContext, origin: string, path: string, data: object) {
	const response = await request.post(`/api/${path}`, { data, headers: { origin } });
	expect(response.ok(), `POST ${path}`).toBe(true);
	return response;
}

async function create(request: APIRequestContext, origin: string, path: string, data: object) {
	const response = await post(request, origin, path, data);
	const [record] = Object.values((await response.json()) as Record<string, { id: string }>);
	return String(record?.id);
}

async function signInByApi(request: APIRequestContext, username: string, password: string) {
	const data = { username, passwordKey: await derivePasswordKey(password, username) };
	return request.post('/api/auth/sign-in/username', { data });
}

async function signInAsNewLecturer(request: APIRequestContext, origin: string) {
	const username = `dosen.${randomUUID().slice(0, 8)}`;
	const account = { target: TARGET, username, name: 'Dosen Contoh', origin };
	const { hash } = new URL(await issueLecturerLink(account));
	const token = new URLSearchParams(hash.slice(1)).get('token');
	const passwordKey = await derivePasswordKey(LECTURER_PASSWORD, username);
	await post(request, origin, 'setup-link-redemptions', { token, username, passwordKey });
	expect((await signInByApi(request, username, LECTURER_PASSWORD)).ok()).toBe(true);
}

async function createClassroom(page: Page, origin: string): Promise<string> {
	const { request } = page;
	await signInAsNewLecturer(request, origin);
	const programId = await create(request, origin, 'programs', { name: 'Astronomi' });
	const courseId = await create(request, origin, 'courses', { name: 'Logika', programId: null });
	const termId = await create(request, origin, 'terms', { startYear: 2026, parity: 'odd' });
	const section = { programId, courseId, termId, name: '1A' };
	const sectionId = await create(request, origin, 'sections', section);
	const passwordKey = await derivePasswordKey(INITIAL_PASSWORD, STUDENT_NUMBER);
	const students = [
		{ studentNumber: STUDENT_NUMBER, name: STUDENT_NAME, passwordKey },
		{ ...CLASSMATE, passwordKey }
	];
	const batch = { importId: randomUUID(), batchNumber: 0, students };
	await post(request, origin, `sections/${sectionId}/enrollments`, batch);
	await page.goto(`/sections/${sectionId}`);
	await page.getByRole('link', { name: 'Mahasiswa', exact: true }).click();
	await expect(page.getByText('2 mahasiswa')).toBeVisible();
	return sectionId;
}

function rowOf(page: Page, studentNumber = STUDENT_NUMBER): Locator {
	return page.getByRole('row', { name: new RegExp(studentNumber) });
}

function actionOf(page: Page, name: string): Locator {
	return rowOf(page).getByRole('button', { name, exact: true });
}

async function openByKeyboard(page: Page, action: string): Promise<Locator> {
	await actionOf(page, action).focus();
	await page.keyboard.press('Enter');
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('button', { name: 'Batal' })).toBeFocused();
	return dialog;
}

async function confirmByKeyboard(page: Page, dialog: Locator, name: string) {
	await page.keyboard.press('Tab');
	await expect(dialog.getByRole('button', { name, exact: true })).toBeFocused();
	await page.keyboard.press('Enter');
}

async function expectSoundScreen(page: Page) {
	const width = page.viewportSize()?.width;
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
	const overflows = await page
		.getByRole('dialog')
		.evaluateAll((boxes) => boxes.map((box) => box.scrollWidth - box.clientWidth));
	expect(overflows.filter(Boolean)).toEqual([]);
	await expectAccessible(page);
}

async function resetByKeyboard(page: Page): Promise<string> {
	let dialog = await openByKeyboard(page, RESET);
	await expect(dialog.getByRole('heading')).toHaveText(`${RESET} ${NAMED}?`);
	await expectSoundScreen(page);
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(actionOf(page, RESET)).toBeFocused();

	dialog = await openByKeyboard(page, RESET);
	await confirmByKeyboard(page, dialog, RESET);
	await expect(dialog.getByText(`Password ${NAMED} sudah direset.`)).toBeFocused();
	const password = await dialog.getByRole('definition').last().innerText();
	expect(password).toMatch(GENERATED_PASSWORD);
	await expectSoundScreen(page);

	await page.keyboard.press('Escape');
	await expect(dialog.getByText('Password mahasiswa ini belum disalin.')).toBeVisible();
	await expectSoundScreen(page);
	await dialog.getByRole('button', { name: BACK }).click();
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
	await dialog.getByRole('button', { name: 'Salin password' }).click();
	await expect(dialog.getByText('Password disalin.')).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(password);
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(actionOf(page, RESET)).toBeFocused();
	return password;
}

async function removeByKeyboard(page: Page) {
	let dialog = await openByKeyboard(page, REMOVE);
	await expect(dialog.getByRole('heading')).toHaveText(`${REMOVE} ${NAMED} dari Kelas ini?`);
	await expectSoundScreen(page);
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(actionOf(page, REMOVE)).toBeFocused();

	dialog = await openByKeyboard(page, REMOVE);
	await confirmByKeyboard(page, dialog, REMOVE);
	await expect(dialog).toHaveCount(0);
	await expect(page.getByText(`${STUDENT_NAME} dikeluarkan dari Kelas ini.`)).toBeVisible();
	await expect(rowOf(page)).toHaveCount(0);
	await expect(page.getByText('1 mahasiswa')).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Mahasiswa', exact: true })).toBeFocused();
}

async function signInWithNewPassword(page: Page, password: string) {
	await page.goto('/login');
	await page.getByLabel('Username').fill(STUDENT_NUMBER);
	await page.getByLabel('Password').fill(INITIAL_PASSWORD);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('alert')).toContainText('Username atau password salah');
	await page.getByLabel('Password').fill(password);
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/password$/);
	await page.getByLabel('Password lama').fill(password);
	await page.getByLabel('Password baru', { exact: true }).fill(NEW_PASSWORD);
	await page.getByLabel('Ulangi password baru').fill(NEW_PASSWORD);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('link', { name: /Astronomi 1A/ })).toBeVisible();
}

test.beforeEach(() => {
	const tables = ['enrollments', 'sections', 'terms', 'courses', 'programs'];
	runSql(
		...tables.map((table) => `delete from ${table}`),
		`delete from users where role = 'student'`
	);
});

test('a reset student signs in anew, then loses the class until reactivated', async ({
	page,
	baseURL,
	browser
}) => {
	const origin = String(baseURL);
	const sectionId = await createClassroom(page, origin);
	await expect(actionOf(page, RESET)).toHaveAccessibleDescription(STUDENT_NAME);
	await expect(actionOf(page, REMOVE)).toHaveAccessibleDescription(STUDENT_NAME);
	await expectSoundScreen(page);
	const password = await resetByKeyboard(page);

	const context = await browser.newContext({ baseURL: origin, viewport: page.viewportSize() });
	const student = await context.newPage();
	await signInWithNewPassword(student, password);

	await removeByKeyboard(page);
	await student.reload();
	await expect(student.getByText('Belum ada Kelas.')).toBeVisible();
	await expect(student.getByRole('link', { name: /Astronomi 1A/ })).toHaveCount(0);
	expect((await student.request.get(`/api/sections/${sectionId}`)).status()).toBe(404);

	await page.getByRole('button', { name: 'Tampilkan yang dikeluarkan' }).click();
	await expect(actionOf(page, REACTIVATE)).toHaveAccessibleDescription(STUDENT_NAME);
	await expectSoundScreen(page);
	await actionOf(page, REACTIVATE).focus();
	await page.keyboard.press('Enter');
	await expect(page.getByText(`${STUDENT_NAME} aktif lagi di Kelas ini.`)).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Sudah dikeluarkan' })).toBeFocused();
	await expect(page.getByText('Belum ada mahasiswa yang dikeluarkan')).toBeVisible();
	await expect(page.getByText('2 mahasiswa')).toBeVisible();
	await expect(actionOf(page, RESET)).toBeVisible();
	await student.reload();
	await expect(student.getByRole('link', { name: /Astronomi 1A/ })).toBeVisible();
	await context.close();

	await page.getByRole('button', { name: 'Sembunyikan yang dikeluarkan' }).click();
	await expect(page.getByRole('heading', { name: 'Sudah dikeluarkan' })).toHaveCount(0);
});

test('a reset with a lost answer is sent again with the same password', async ({
	page,
	baseURL
}) => {
	const origin = String(baseURL);
	await createClassroom(page, origin);
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: 640 });
	const sentKeys: string[] = [];
	page.on('request', (request) => {
		if (request.url().endsWith('/password-resets')) sentKeys.push(String(request.postData()));
	});
	await page.route(
		'**/password-resets',
		async (route) => {
			await route.fetch();
			await route.abort('connectionreset');
		},
		{ times: 1 }
	);
	await expectSoundScreen(page);
	const dialog = await openByKeyboard(page, RESET);
	await confirmByKeyboard(page, dialog, RESET);

	await expect(dialog.getByRole('alert')).toContainText('Tidak ada sambungan ke server.');
	await expect(dialog.getByRole('definition')).toHaveCount(0);
	await expectSoundScreen(page);
	await page.keyboard.press('Escape');
	await expect(dialog.getByText('Belum pasti apakah password sudah direset.')).toBeVisible();
	await expectSoundScreen(page);
	await dialog.getByRole('button', { name: BACK }).click();
	await page.goBack();
	await expect(dialog.getByText('Tutup layar ini?')).toBeFocused();
	await expect(page).toHaveURL(/\/students$/);
	await dialog.getByRole('button', { name: BACK }).click();
	await dialog.getByRole('button', { name: 'Coba lagi' }).click();

	const password = await dialog.getByRole('definition').last().innerText();
	expect(sentKeys).toHaveLength(2);
	expect(new Set(sentKeys).size).toBe(1);
	expect(sentKeys[0]).not.toContain(password);
	await dialog.getByRole('button', { name: 'Tutup', exact: true }).click();
	await dialog.getByRole('button', { name: 'Tetap tutup' }).click();
	await expect(dialog).toHaveCount(0);
	expect((await signInByApi(page.request, STUDENT_NUMBER, password)).ok()).toBe(true);
});

test('the actions fit the narrowest width in English', async ({ page, baseURL }) => {
	await createClassroom(page, String(baseURL));
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: 640 });
	await useLanguage(page, 'English');
	await expectSoundScreen(page);
	await actionOf(page, 'Remove').click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('heading')).toHaveText(`Remove ${NAMED} from this class?`);
	await expectSoundScreen(page);
	await page.route('**/enrollments/*', (route) => route.abort('connectionreset'), { times: 1 });
	await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(dialog.getByRole('alert')).toContainText('There is no connection to the server.');
	await expectSoundScreen(page);
	await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
	await page.getByRole('button', { name: 'Show removed students' }).click();
	await expect(actionOf(page, 'Reactivate')).toBeVisible();
	await expectSoundScreen(page);
});

test('a student removed elsewhere cannot be reset', async ({ page, baseURL }) => {
	await createClassroom(page, String(baseURL));
	const dialog = await openByKeyboard(page, RESET);
	runSql(`update enrollments set status = 'removed'`);
	await confirmByKeyboard(page, dialog, RESET);

	await expect(dialog.getByRole('alert')).toContainText('tidak lagi terdaftar di Kelas ini.');
	await expect(dialog.getByRole('definition')).toHaveCount(0);
	await expectSoundScreen(page);
	await expect(page.getByText('0 mahasiswa')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Mahasiswa', exact: true })).toBeFocused();
});
