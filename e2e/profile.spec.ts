import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	createSampleSection,
	signInAsNewLecturer,
	signInAsStudent,
	type SampleStudent
} from './classroom.ts';
import { closeHeader, expectInHeader, openHeader, useLanguage } from './header.ts';

const NAME = 'Dosen Contoh';
const PREFIX = 'Gelar depan (opsional)';
const SUFFIX = 'Gelar belakang (opsional)';
const FULL_NAME = 'Dr. Dosen Contoh, M.Hum.';
const SAVED = 'Profil disimpan.';
const TOO_LONG = 'Gelar paling panjang 50 huruf.';
const LONGEST = 'A'.repeat(50);
const WIDE_WIDTH = 1920;
const WIDTHS = [320, 390, WIDE_WIDTH];
const HEIGHT = 844;
const HAS_FORM = 'data-has-form';
const PROFILE_API = '**/api/lecturer-profiles/mine';

const preview = (page: Page) => page.getByTestId('name-preview');
const lecturerRow = (page: Page) => page.locator('dt:text-is("Dosen") + dd');

async function openProfile(page: Page) {
	await page.goto('/');
	await (await openHeader(page)).getByRole('link', { name: 'Profil' }).click();
	await expect(page).toHaveURL(/\/profile$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Profil');
}

async function saveTitles(page: Page, prefix: string, suffix: string) {
	await page.getByLabel(PREFIX).fill(prefix);
	await page.getByLabel(SUFFIX).fill(suffix);
	await page.getByRole('button', { name: 'Simpan' }).click();
}

async function expectFits(page: Page) {
	const width = page.viewportSize()?.width;
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

async function expectWholeInHeader(page: Page, name: string) {
	const shown = page.getByRole('banner').getByText(name, { exact: true });
	const clipped = await shown.evaluate((element) => [
		element.scrollWidth - element.clientWidth,
		element.scrollHeight - element.clientHeight
	]);
	expect(clipped).toEqual([0, 0]);
}

async function newStudentPage(browser: Browser, baseURL: string, student: SampleStudent) {
	const context = await browser.newContext({ baseURL });
	const page = await context.newPage();
	await signInAsStudent(page, student);
	return page;
}

async function watchForForms(page: Page) {
	await page.addInitScript((attribute) => {
		const isForm = (node: Node) =>
			node instanceof Element && (node.matches('form') || node.querySelector('form') !== null);
		new MutationObserver((records) => {
			const added = records.flatMap((record) => [...record.addedNodes]);
			if (added.some(isForm)) document.documentElement.setAttribute(attribute, '');
		}).observe(document, { childList: true, subtree: true });
	}, HAS_FORM);
}

test('a lecturer saves titles and sees the full name at once', async ({ page }) => {
	await signInAsNewLecturer(page);
	await openProfile(page);
	await expect(page).toHaveTitle('Profil | LMS');
	await expect(page.getByText('Nama dan username tidak bisa diubah di sini.')).toBeVisible();
	await expect(page.getByRole('textbox')).toHaveCount(2);
	await expect(page.getByLabel(PREFIX)).toHaveAccessibleDescription('Contoh: Dr.');
	await expect(page.getByLabel(SUFFIX)).toHaveAccessibleDescription('Contoh: M.Hum.');
	await expect(preview(page)).toHaveText(NAME);
	await expectAccessible(page);

	await page.getByLabel(PREFIX).fill('Dr.');
	await page.getByLabel(SUFFIX).pressSequentially(', M.Hum.');
	await expect(preview(page)).toHaveText(FULL_NAME);
	await page.keyboard.press('Enter');
	await expect(page.getByText(SAVED)).toBeVisible();
	await expect(page).toHaveURL(/\/profile$/);
	await expect(page.getByLabel(SUFFIX)).toHaveValue('M.Hum.');
	await expectInHeader(page, FULL_NAME);

	await page.reload();
	await expect(page.getByLabel(PREFIX)).toHaveValue('Dr.');
	await expect(page.getByLabel(SUFFIX)).toHaveValue('M.Hum.');

	await saveTitles(page, '', '');
	await expect(preview(page)).toHaveText(NAME);
	const header = await openHeader(page);
	await expect(header.getByText(NAME, { exact: true })).toBeVisible();
	await closeHeader(page);
});

test('a title of 51 characters is refused and one of 50 is saved', async ({ page }) => {
	await signInAsNewLecturer(page);
	await openProfile(page);
	let sent = 0;
	page.on('request', (request) => {
		if (request.method() === 'PUT') sent += 1;
	});
	for (const label of [PREFIX, SUFFIX]) {
		await page.getByLabel(label).fill(`${LONGEST}A`);
		await page.getByRole('button', { name: 'Simpan' }).click();
		await expect(page.getByLabel(label)).toBeFocused();
		await expect(page.getByLabel(label)).toHaveAttribute('aria-invalid', 'true');
		await expect(page.getByText(TOO_LONG)).toBeVisible();
		await expectAccessible(page);
		await page.getByLabel(label).fill('');
	}
	expect(sent).toBe(0);

	await saveTitles(page, LONGEST, `, ${LONGEST}`);
	await expect(page.getByText(SAVED)).toBeVisible();
	await expect(page.getByText(TOO_LONG)).toHaveCount(0);
	await expect(page.getByLabel(SUFFIX)).toHaveValue(LONGEST);
});

test('a save that gets no answer keeps what was typed and says so', async ({ page }) => {
	await signInAsNewLecturer(page);
	await openProfile(page);
	await page.route(PROFILE_API, (route) => route.abort());

	await saveTitles(page, 'Dr.', 'M.Hum.');

	await expect(page.getByRole('alert')).toContainText('Tidak ada sambungan ke server.');
	await expect(page.getByLabel(PREFIX)).toHaveValue('Dr.');
	await expect(page.getByLabel(SUFFIX)).toHaveValue('M.Hum.');
	await expectAccessible(page);
});

test('a student sees the lecturer with the titles of the moment', async ({
	page,
	browser,
	baseURL
}) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const student = await addSampleStudent(page, section.id);
	await openProfile(page);
	await saveTitles(page, 'Dr.', 'M.Hum.');
	await expect(page.getByText(SAVED)).toBeVisible();
	await page.goto(`/sections/${section.id}`);
	await expect(page.getByText(section.course).first()).toBeAttached();
	await expect(lecturerRow(page)).toHaveCount(0);

	const reader = await newStudentPage(browser, String(baseURL), student);
	for (const path of ['', '/assignments']) {
		await reader.goto(`/sections/${section.id}${path}`);
		await expect(lecturerRow(reader)).toHaveText(FULL_NAME);
	}
	await expectAccessible(reader);
	await useLanguage(reader, 'English');
	await expect(reader.locator('dt:text-is("Lecturer") + dd')).toHaveText(FULL_NAME);
	await useLanguage(reader, 'Bahasa Indonesia');

	await openProfile(page);
	await saveTitles(page, '', '');
	await expect(page.getByText(SAVED).last()).toBeVisible();
	await expect(preview(page)).toHaveText(NAME);
	await reader.reload();
	await expect(lecturerRow(reader)).toHaveText(NAME);
	await reader.context().close();
});

test('long titles never make a page scroll sideways', async ({ page, browser, baseURL }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const student = await addSampleStudent(page, section.id);
	await openProfile(page);
	await saveTitles(page, LONGEST, LONGEST);
	await expect(page.getByText(SAVED)).toBeVisible();
	const reader = await newStudentPage(browser, String(baseURL), student);
	const fullName = `${LONGEST} ${NAME}, ${LONGEST}`;

	for (const width of WIDTHS) {
		await page.setViewportSize({ width, height: HEIGHT });
		for (const path of ['/profile', `/sections/${section.id}`]) {
			await page.goto(path);
			await expectInHeader(page, fullName);
			if (width === WIDE_WIDTH) await expectWholeInHeader(page, fullName);
			await expectFits(page);
			const panel = await openHeader(page);
			expect(await panel.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
			await closeHeader(page);
		}
		await reader.setViewportSize({ width, height: HEIGHT });
		await reader.goto(`/sections/${section.id}`);
		await expect(lecturerRow(reader)).toHaveText(fullName);
		await expectFits(reader);
	}
	await reader.context().close();
});

test('a student is sent home from the profile without seeing the form', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const student = await addSampleStudent(page, section.id);
	await watchForForms(page);
	await page.goto('/profile');
	await expect(page.locator('html')).toHaveAttribute(HAS_FORM);

	await signInAsStudent(page, student);
	await page.goto('/profile');

	await expect(page).toHaveURL(/\/$/);
	await expect(page.getByRole('link', { name: section.course })).toBeVisible();
	await expect(page.locator('html')).not.toHaveAttribute(HAS_FORM);
	const header = await openHeader(page);
	await expect(header.getByRole('link', { name: 'Ganti password' })).toBeVisible();
	await expect(header.getByRole('link', { name: 'Profil' })).toHaveCount(0);
});

test('a visitor is sent from the profile to the login page', async ({ page }) => {
	await page.goto('/profile');

	await expect(page).toHaveURL(/\/login$/);
});
