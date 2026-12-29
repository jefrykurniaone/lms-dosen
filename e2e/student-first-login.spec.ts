import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { cfArguments, issueLecturerLink, type LinkTarget } from '../scripts/lecturer-link.ts';
import { derivePasswordKey } from '../src/lib/password-key.ts';
import { expectAccessible } from './axe.ts';
import { expectInHeader, openHeader } from './header.ts';

type Classroom = { openId: string; studentNumber: string };

const TARGET: LinkTarget = { kind: 'local', persistTo: '.cloudflare/state-e2e' };
const LECTURER_PASSWORD = 'Kopi-Tubruk-2026';
const INITIAL_PASSWORD = 'Awal-Sekali-2026';
const NEW_PASSWORD = 'Teh-Melati-2026';
const LATER_PASSWORD = 'Susu-Jahe-2026';
const STUDENT_NUMBER = '00012345';
const STUDENT_NAME = 'Mahasiswa Contoh 1';
const SECTION = 'Logika, Astronomi 1A';
const HOME_HEADING = 'Kelas saya';
const CHANGE_PASSWORD = 'Ganti password';
const CURRENT_PASSWORD_LABEL = 'Password lama';
const MUST_CHANGE = 'Buat password Anda sendiri dulu.';
const NARROWEST_WIDTH = 320;
const MAXIMUM_TABS = 40;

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

async function signInByApi(
	request: APIRequestContext,
	origin: string,
	username: string,
	password: string
) {
	const passwordKey = await derivePasswordKey(password, username);
	await post(request, origin, 'auth/sign-in/username', { username, passwordKey });
}

async function signInAsNewLecturer(request: APIRequestContext, origin: string) {
	const username = `dosen.${randomUUID().slice(0, 8)}`;
	const account = { target: TARGET, username, name: 'Dosen Contoh', origin };
	const { hash } = new URL(await issueLecturerLink(account));
	const token = new URLSearchParams(hash.slice(1)).get('token');
	const passwordKey = await derivePasswordKey(LECTURER_PASSWORD, username);
	await post(request, origin, 'setup-link-redemptions', { token, username, passwordKey });
	await signInByApi(request, origin, username, LECTURER_PASSWORD);
}

async function createClassroom(page: Page, origin: string): Promise<Classroom> {
	const { request } = page;
	await signInAsNewLecturer(request, origin);
	const programId = await create(request, origin, 'programs', { name: 'Astronomi' });
	const courseId = await create(request, origin, 'courses', { name: 'Logika', programId: null });
	const odd = await create(request, origin, 'terms', { startYear: 2026, parity: 'odd' });
	const even = await create(request, origin, 'terms', { startYear: 2025, parity: 'even' });
	const passwordKey = await derivePasswordKey(INITIAL_PASSWORD, STUDENT_NUMBER);
	const sectionIds: string[] = [];
	for (const [termId, name] of [
		[odd, '1A'],
		[even, '2B'],
		[odd, '3C']
	]) {
		const section = { programId, courseId, termId, name };
		const sectionId = await create(request, origin, 'sections', section);
		const students = [{ studentNumber: STUDENT_NUMBER, name: STUDENT_NAME, passwordKey }];
		const batch = { importId: randomUUID(), batchNumber: 0, students };
		await post(request, origin, `sections/${sectionId}/enrollments`, batch);
		sectionIds.push(sectionId);
	}
	runSql(`update enrollments set status = 'removed' where section_id = '${sectionIds[2]}'`);
	await page.context().clearCookies();
	return { openId: String(sectionIds[0]), studentNumber: STUDENT_NUMBER };
}

async function tabTo(page: Page, target: Locator) {
	await expect(target).toBeVisible();
	for (let presses = 0; presses < MAXIMUM_TABS; presses += 1) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press('Tab');
	}
	throw new Error(`Tab never reached ${String(target)}`);
}

async function expectScreen(page: Page, heading: string) {
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
	const width = page.viewportSize()?.width;
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
	await expectAccessible(page);
}

async function signInWithKeyboard(page: Page, password: string) {
	await tabTo(page, page.getByLabel('Username'));
	await page.keyboard.type(STUDENT_NUMBER);
	await page.keyboard.press('Tab');
	await page.keyboard.type(password);
	await page.keyboard.press('Enter');
}

async function changeWithKeyboard(page: Page, current: string, next: string) {
	await tabTo(page, page.getByLabel(CURRENT_PASSWORD_LABEL));
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type(current);
	for (const label of ['Password baru', 'Ulangi password baru']) {
		await tabTo(page, page.getByLabel(label, { exact: true }));
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.type(next);
	}
	await page.keyboard.press('Enter');
}

async function expectHeldBack(page: Page, address: string) {
	await page.goto(address);
	await expect(page).toHaveURL(/\/password$/);
	await expectScreen(page, CHANGE_PASSWORD);
}

async function expectRefusedChanges(page: Page) {
	await changeWithKeyboard(page, INITIAL_PASSWORD, INITIAL_PASSWORD);
	await expect(page.getByRole('alert')).toHaveText(
		'Password baru harus berbeda dari password lama.'
	);
	await changeWithKeyboard(page, LATER_PASSWORD, NEW_PASSWORD);
	await expect(page.getByRole('alert')).toContainText('Password lama salah');
	await expect(page.getByLabel(CURRENT_PASSWORD_LABEL)).toBeFocused();
	await expect(page.getByLabel(CURRENT_PASSWORD_LABEL)).toHaveValue('');
	await expectAccessible(page);
}

async function walkFirstSignIn(page: Page, { openId }: Classroom) {
	await page.goto('/login');
	await signInWithKeyboard(page, INITIAL_PASSWORD);
	await expect(page).toHaveURL(/\/password$/);
	await expectInHeader(page, STUDENT_NAME);
	await expect(page.getByText(MUST_CHANGE)).toBeVisible();
	await expectHeldBack(page, `/sections/${openId}`);
	await expectHeldBack(page, '/');
	await expectRefusedChanges(page);
	await changeWithKeyboard(page, INITIAL_PASSWORD, NEW_PASSWORD);

	await expectScreen(page, HOME_HEADING);
	await expect(page.getByText('Password diganti.')).toBeVisible();
	await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText([
		'Ganjil 2026/2027',
		'Genap 2025/2026'
	]);
	await expect(page.getByRole('main').getByRole('listitem')).toHaveText([
		/Logika\s*Astronomi 1A/,
		/Logika\s*Astronomi 2B/
	]);

	await tabTo(page, page.getByRole('link', { name: /Astronomi 1A/ }));
	await page.keyboard.press('Enter');
	await expectScreen(page, SECTION);
	await expect(page.getByRole('heading', { name: 'Rincian Kelas' })).toBeVisible();
}

async function tabIntoHeader(page: Page): Promise<Locator> {
	return openHeader(page, async (toggle) => {
		await tabTo(page, toggle);
		await page.keyboard.press('Enter');
	});
}

async function walkLaterChange(page: Page) {
	const header = await tabIntoHeader(page);
	await tabTo(page, header.getByRole('link', { name: CHANGE_PASSWORD }));
	await page.keyboard.press('Enter');
	await expectScreen(page, CHANGE_PASSWORD);
	await expect(page.getByText(MUST_CHANGE)).toHaveCount(0);
	await changeWithKeyboard(page, NEW_PASSWORD, LATER_PASSWORD);
	await expectScreen(page, HOME_HEADING);

	const again = await tabIntoHeader(page);
	await tabTo(page, again.getByRole('button', { name: 'Keluar' }));
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/login$/);
	await expect(page.getByLabel('Username')).toBeVisible();
	await signInWithKeyboard(page, INITIAL_PASSWORD);
	await expect(page.getByRole('alert')).toContainText('Username atau password salah');
}

test.beforeEach(() => {
	const tables = ['enrollments', 'sections', 'terms', 'courses', 'programs'];
	runSql(
		...tables.map((table) => `delete from ${table}`),
		`delete from users where role = 'student'`
	);
});

test('a new student must change the password, then sees the open classes', async ({
	page,
	baseURL,
	playwright
}) => {
	const origin = String(baseURL);
	const classroom = await createClassroom(page, origin);
	const otherDevice = await playwright.request.newContext({ baseURL: origin });
	await signInByApi(otherDevice, origin, classroom.studentNumber, INITIAL_PASSWORD);

	await walkFirstSignIn(page, classroom);

	const session = await otherDevice.get('/api/auth/get-session');
	expect(await session.json()).toEqual({ user: null });
	await otherDevice.dispose();
	await walkLaterChange(page);
});

test('the same flow works by keyboard at the narrowest width', async ({ page, baseURL }) => {
	const classroom = await createClassroom(page, String(baseURL));
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: 640 });

	await walkFirstSignIn(page, classroom);
	await walkLaterChange(page);
});

test('a student without a class reads why the list is empty', async ({ page, baseURL }) => {
	await createClassroom(page, String(baseURL));
	runSql(
		`update enrollments set status = 'removed'`,
		`update users set must_change_password = 0 where role = 'student'`
	);

	await page.goto('/login');
	await signInWithKeyboard(page, INITIAL_PASSWORD);

	await expectScreen(page, HOME_HEADING);
	await expect(page.getByText('Belum ada Kelas.')).toBeVisible();
	await expect(page.getByText('Kalau seharusnya sudah ada, hubungi dosen Anda.')).toBeVisible();
});
