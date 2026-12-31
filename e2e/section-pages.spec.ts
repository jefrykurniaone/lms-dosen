import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	createSampleSection,
	signInAsNewLecturer,
	signInAsStudent,
	type SampleSection
} from './classroom.ts';
import { useLanguage } from './header.ts';

const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const NARROWEST_WIDTH = 320;
const NARROW_HEIGHT = 640;
const MAXIMUM_TABS = 40;
const HAS_FORM = 'data-has-form';
const EMPTY = 'Belum ada materi.';
const SCHEME = 'Pengaturan penilaian';

const LECTURER_PAGES = [
	{ link: 'Materi', path: '', heading: 'Materi', title: 'Materi' },
	{ link: 'Tugas', path: '/assignments', heading: 'Tugas', title: 'Tugas' },
	{ link: 'Nilai', path: '/scores', heading: 'Nilai', title: 'Nilai' },
	{ link: 'Mahasiswa', path: '/students', heading: 'Mahasiswa', title: 'Mahasiswa' },
	{ link: 'Pengaturan', path: '/settings', heading: 'Ubah nama kelas', title: 'Pengaturan' }
];

function menuOf(page: Page): Locator {
	return page.getByRole('navigation', { name: 'Menu Kelas' });
}

async function expectMaterials(page: Page, section: SampleSection) {
	await expect(page).toHaveURL(new RegExp(`/sections/${section.id}$`));
	await expect(page.getByText(EMPTY)).toBeVisible();
	await expect(page).toHaveTitle(`Materi ${section.label} | LMS`);
	await expect(menuOf(page).getByRole('link', { name: 'Materi' })).toHaveAttribute(
		'aria-current',
		'page'
	);
}

async function expectFits(page: Page) {
	const width = page.viewportSize()?.width;
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

async function openByKeyboard(page: Page, target: Locator) {
	await expect(target).toBeVisible();
	for (let presses = 0; presses < MAXIMUM_TABS; presses += 1) {
		if (await target.evaluate((element) => element === document.activeElement)) {
			return page.keyboard.press('Enter');
		}
		await page.keyboard.press('Tab');
	}
	throw new Error(`Tab never reached ${String(target)}`);
}

async function walkLecturerMenu(page: Page, section: SampleSection) {
	const menu = menuOf(page);
	await expect(menu.getByRole('link')).toHaveText(LECTURER_PAGES.map(({ link }) => link));
	for (const { link, path, heading, title } of [...LECTURER_PAGES].reverse()) {
		await openByKeyboard(page, menu.getByRole('link', { name: link }));
		await expect(page).toHaveURL(new RegExp(`/sections/${section.id}${path}$`));
		await expect(page.getByRole('heading', { level: 2, name: heading })).toBeVisible();
		await expect(page).toHaveTitle(`${title} ${section.label} | LMS`);
		await expect(menu.locator('[aria-current="page"]')).toHaveText(link);
		await expectFits(page);
		await expectAccessible(page);
	}
}

async function walkToScheme(page: Page, section: SampleSection) {
	await openByKeyboard(page, menuOf(page).getByRole('link', { name: 'Nilai' }));
	await openByKeyboard(page, page.getByRole('link', { name: 'Pengaturan penilaian' }));
	await expect(page).toHaveURL(new RegExp(`/sections/${section.id}/scores/scheme$`));
	await expect(page.getByRole('heading', { level: 2, name: SCHEME })).toBeVisible();
	await expect(page).toHaveTitle(`${SCHEME} ${section.label} | LMS`);
	await expect(menuOf(page).locator('[aria-current="true"]')).toHaveText('Nilai');
	await expectAccessible(page);
}

async function openScoresAsStudent(page: Page, section: SampleSection) {
	await menuOf(page).getByRole('link', { name: 'Nilai' }).click();
	await expect(page.getByText('Penilaian belum diatur dosen.')).toBeVisible();
	await expect(page).toHaveTitle(`Nilai ${section.label} | LMS`);
	await expect(menuOf(page).locator('[aria-current="page"]')).toHaveText('Nilai');
	await expectAccessible(page);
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

async function openFromSidebar(page: Page, section: SampleSection) {
	const toggle = page.getByRole('button', { name: 'Daftar Kelas' });
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kelas saya');
	if (await toggle.isVisible()) await toggle.click();
	await page.getByRole('link', { name: section.label }).click();
}

test('a lecturer lands on the materials from every way in', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);

	await page.goto('/');
	const listed = `${section.course} ${section.program} ${section.name}`;
	await page.getByRole('main').getByRole('link', { name: listed }).click();
	await expectMaterials(page, section);

	await page.goto('/');
	await openFromSidebar(page, section);
	await expectMaterials(page, section);

	await page.goto('/');
	await page.getByRole('button', { name: 'Buat Kelas' }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Mata kuliah').selectOption(section.course);
	await dialog.getByLabel('Prodi').selectOption(section.program);
	await dialog.getByLabel('Nama kelas (contoh: 1A)').fill('1B');
	await page.keyboard.press('Enter');
	await expect(page.getByText(EMPTY)).toBeVisible();
	await expect(page).toHaveTitle(`Materi ${section.course}, ${section.program} 1B | LMS`);
});

test('a lecturer uses the class menu with the keyboard', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	await page.goto(`/sections/${section.id}`);
	await expectMaterials(page, section);
	await walkLecturerMenu(page, section);
	await walkToScheme(page, section);
});

test('the class menu fits the narrowest width for a lecturer', async ({ page }) => {
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: NARROW_HEIGHT });
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	await page.goto(`/sections/${section.id}`);
	await expectMaterials(page, section);
	await walkLecturerMenu(page, section);
});

test('a student gets the materials, the class details and no settings', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const student = await addSampleStudent(page, section.id);
	await watchForForms(page);
	await page.goto(`/sections/${section.id}/settings`);
	await expect(page.locator('html')).toHaveAttribute(HAS_FORM);

	await signInAsStudent(page, student);
	await page.goto('/');
	await page.getByRole('link', { name: section.course }).click();
	await expectMaterials(page, section);
	await expect(menuOf(page).getByRole('link')).toHaveText(['Materi', 'Tugas', 'Nilai']);
	await expect(page.getByRole('heading', { name: 'Rincian Kelas' })).toBeVisible();
	await expectAccessible(page);
	await openScoresAsStudent(page, section);

	await page.goto(`/sections/${section.id}/settings`);
	await expectMaterials(page, section);
	await expect(page.locator('html')).not.toHaveAttribute(HAS_FORM);

	await page.goto(`/sections/${section.id}/scores/scheme`);
	await expectMaterials(page, section);
	await expect(page.getByRole('heading', { name: SCHEME })).toHaveCount(0);
});

test('a student uses the class menu at the narrowest width', async ({ page }) => {
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: NARROW_HEIGHT });
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const student = await addSampleStudent(page, section.id);
	await signInAsStudent(page, student);
	await page.goto(`/sections/${section.id}`);
	await expectMaterials(page, section);
	await openByKeyboard(page, menuOf(page).getByRole('link', { name: 'Materi' }));
	await expectMaterials(page, section);
	await expectFits(page);
	await expectAccessible(page);
});

test('the tab title follows loading, failure and a missing class', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const address = `**/api/sections/${section.id}`;
	const gate = Promise.withResolvers<void>();
	await page.route(address, async (route) => {
		await gate.promise;
		await route.abort();
	});

	await page.goto(`/sections/${section.id}`);
	await expect(page).toHaveTitle('Memuat… | LMS');
	gate.resolve();
	await expect(page).toHaveTitle('Kelas gagal dimuat | LMS');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kelas gagal dimuat');
	await page.unroute(address);
	await page.getByRole('button', { name: 'Coba lagi' }).click();
	await expectMaterials(page, section);

	await page.goto(`/sections/${MISSING_ID}`);
	await expect(page).toHaveTitle('Kelas tidak ditemukan | LMS');
});

test('the materials text and titles come in English too', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	await page.goto(`/sections/${section.id}`);
	await expectMaterials(page, section);
	await useLanguage(page, 'English');
	await expect(page.getByText('No materials yet.')).toBeVisible();
	await expect(page).toHaveTitle(`Materials of ${section.label} | LMS`);
	await page.goto(`/sections/${section.id}/settings`);
	await expect(page).toHaveTitle(`Settings of ${section.label} | LMS`);
});

test('a class with a student says why it cannot be deleted', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	await addSampleStudent(page, section.id);
	await page.goto(`/sections/${section.id}/settings`);
	await expect(page.getByText(/tidak punya materi atau tugas\.$/)).toBeVisible();
	await page.getByRole('button', { name: 'Hapus Kelas' }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Hapus' }).click();
	await expect(dialog.getByRole('alert')).toHaveText(
		'Kelas ini sudah punya mahasiswa, materi, atau tugas, jadi tidak bisa dihapus.'
	);
	await expectAccessible(page);
});
