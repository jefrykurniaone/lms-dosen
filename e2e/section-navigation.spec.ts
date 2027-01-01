import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	signInAsNewLecturer,
	signInAsStudent,
	type SampleSection
} from './classroom.ts';

const LOADING = 'Memuat…';
const NO_MATERIALS = 'Belum ada materi.';
const PDF_NAME = 'Tiga halaman.pdf';
const SETTLE_MS = 500;
const RENAMED = '1B';
const WIDE_SCREEN = { width: 1920, height: 1080 };
const BELOW_BREAKPOINT = { width: 700, height: 900 };
const PHONE_WIDTHS = [390, 320];
const PHONE_HEIGHT = 700;
const LEAST_PAGE_WIDTH = 800;
const NARROW_COLUMN = 448;
const LEAST_TARGET = 24;

const STOPS = [
	{ link: 'Tugas', reads: ['/assignments'], shows: 'Belum ada tugas.' },
	{ link: 'Nilai', reads: ['/grading-scheme'], shows: 'Belum ada penilaian.' },
	{ link: 'Mahasiswa', reads: ['/enrollments'], shows: /^Belum ada mahasiswa di Kelas ini/ },
	{ link: 'Pengaturan', reads: [], shows: 'Ubah nama kelas' },
	{ link: 'Materi', reads: ['/materials'], shows: NO_MATERIALS },
	{ link: 'Tugas', reads: ['/assignments'], shows: 'Belum ada tugas.' }
];

test.afterEach(clearCoursework);

function originOf(): string {
	return new URL(String(test.info().project.use.baseURL)).origin;
}

function menuLink(page: Page, name: string): Locator {
	return page.getByRole('navigation', { name: 'Menu Kelas' }).getByRole('link', { name });
}

function title(page: Page): Locator {
	return page.getByRole('heading', { level: 1 });
}

function apiReads(page: Page) {
	const paths: string[] = [];
	page.on('request', (request) => {
		const { pathname } = new URL(request.url());
		if (request.method() === 'GET' && pathname.startsWith('/api/sections/')) paths.push(pathname);
	});
	return paths;
}

async function watchForLoadingTitle(page: Page) {
	await page.evaluate((loading) => {
		new MutationObserver(() => {
			const heading = document.querySelector('h1')?.textContent?.trim();
			if (heading === loading) document.documentElement.dataset.reloaded = '';
		}).observe(document.body, { childList: true, characterData: true, subtree: true });
	}, LOADING);
}

async function openSidebarSection(page: Page, section: SampleSection) {
	const toggle = page.getByRole('button', { name: 'Daftar Kelas' });
	if (await toggle.isVisible()) await toggle.click();
	await page.getByRole('link', { name: section.label }).click();
}

async function twoSections(page: Page) {
	await signInAsNewLecturer(page);
	const left = await createSampleSection(page);
	const entered = await createSampleSection(page);
	return { left, entered };
}

async function hold(page: Page, address: string, method: string) {
	const gate = Promise.withResolvers<void>();
	await page.route(address, async (route) => {
		if (route.request().method() === method) await gate.promise;
		await route.continue();
	});
	return async () => {
		const answered = page.waitForResponse((response) => response.request().method() === method);
		gate.resolve();
		await (await answered).finished();
		await page.waitForTimeout(SETTLE_MS);
	};
}

test('moving through the menu reads the class once and each page once', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const base = `/api/sections/${section.id}`;
	const reads = apiReads(page);
	await page.goto(`/sections/${section.id}`);
	await expect(page.getByText(NO_MATERIALS)).toBeVisible();
	expect(reads.splice(0).sort()).toEqual([base, `${base}/materials`]);
	await watchForLoadingTitle(page);

	for (const stop of STOPS) {
		await menuLink(page, stop.link).click();
		await expect(page.getByText(stop.shows)).toBeVisible();
		await expect(title(page)).toHaveText(section.label);
		await page.waitForTimeout(SETTLE_MS);
		expect(reads.splice(0), stop.link).toEqual(stop.reads.map((read) => `${base}${read}`));
	}
	await expect(page.locator('html')).not.toHaveAttribute('data-reloaded');
});

test('another class is read once and nothing of the last one stays', async ({ page }) => {
	const { left, entered } = await twoSections(page);
	await page.goto(`/sections/${left.id}`);
	await expect(page.getByText(NO_MATERIALS)).toBeVisible();
	const reads = apiReads(page);

	await openSidebarSection(page, entered);

	await expect(title(page)).toHaveText(entered.label);
	await expect(page.getByText(NO_MATERIALS)).toBeVisible();
	await page.waitForTimeout(SETTLE_MS);
	const base = `/api/sections/${entered.id}`;
	expect(reads.sort()).toEqual([base, `${base}/materials`]);
});

test('a late answer for the class left behind is dropped', async ({ page }) => {
	const { left, entered } = await twoSections(page);
	const release = await hold(page, `**/api/sections/${left.id}`, 'GET');
	await page.goto(`/sections/${left.id}`);
	await expect(title(page)).toHaveText(LOADING);

	await openSidebarSection(page, entered);
	await expect(title(page)).toHaveText(entered.label);
	await release();

	await expect(title(page)).toHaveText(entered.label);
});

async function rename(page: Page, name: string) {
	await page.getByLabel('Nama kelas (contoh: 1A)').fill(name);
	await page.getByRole('button', { name: 'Simpan', exact: true }).click();
}

test('a new class name shows at once and stays through the menu', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const renamed = `${section.course}, ${section.program} ${RENAMED}`;
	await page.goto(`/sections/${section.id}/settings`);
	await expect(title(page)).toHaveText(section.label);
	const reads = apiReads(page);

	await rename(page, RENAMED);
	await expect(title(page)).toHaveText(renamed);
	await menuLink(page, 'Materi').click();
	await expect(page.getByText(NO_MATERIALS)).toBeVisible();

	await expect(title(page)).toHaveText(renamed);
	await expect(page).toHaveTitle(`Materi ${renamed} | LMS`);
	expect(reads).not.toContain(`/api/sections/${section.id}`);
});

test('a late rename does not bring back the class left behind', async ({ page }) => {
	const { left, entered } = await twoSections(page);
	await page.goto(`/sections/${left.id}/settings`);
	await expect(title(page)).toHaveText(left.label);
	const release = await hold(page, `**/api/sections/${left.id}`, 'PATCH');

	await rename(page, RENAMED);
	await openSidebarSection(page, entered);
	await expect(title(page)).toHaveText(entered.label);
	await release();

	await expect(title(page)).toHaveText(entered.label);
});

async function expectMarked(page: Page, name: string, current: 'page' | 'true') {
	const marked = page.getByRole('navigation', { name: 'Menu Kelas' }).locator('[aria-current]');
	await expect(marked).toHaveText(name);
	await expect(marked).toHaveAttribute('aria-current', current);
	await expect(marked).toHaveCSS('font-weight', '500');
	const underline = await marked.evaluate((link) => getComputedStyle(link).borderBottomColor);
	expect(underline).not.toBe('rgba(0, 0, 0, 0)');
}

async function seedPdf(page: Page) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const headers = { origin: originOf() };
	const address = `/api/sections/${section.id}/files?${new URLSearchParams({ name: PDF_NAME })}`;
	const uploaded = await page.request.post(address, {
		data: readFileSync('e2e/fixtures/three-pages.pdf'),
		headers: { ...headers, 'content-type': 'application/octet-stream' }
	});
	const { file } = (await uploaded.json()) as { file: { id: string } };
	const data = { title: PDF_NAME, fileId: file.id };
	await page.request.post(`/api/sections/${section.id}/materials`, { data, headers });
	return { section, viewer: `/sections/${section.id}/files/${file.id}` };
}

test('the menu marks the section being read', async ({ page }) => {
	const { section } = await seedPdf(page);
	await page.goto(`/sections/${section.id}/assignments`);
	await expectMarked(page, 'Tugas', 'page');
	await page.getByRole('link', { name: 'Buat tugas' }).click();
	await expect(page.getByLabel('Judul')).toBeVisible();
	await expectMarked(page, 'Tugas', 'true');
	await page.getByLabel('Judul').fill('Esai Logika');
	await page.getByLabel('Deadline (WIB)').fill('2090-01-05T02:30');
	await page.getByRole('button', { name: 'Simpan tugas' }).click();
	await expect(page.getByRole('link', { name: 'Ubah tugas' })).toBeVisible();
	await expectMarked(page, 'Tugas', 'true');
	await expectAccessible(page);
	await page.getByRole('link', { name: 'Ubah tugas' }).click();
	await expect(page.getByLabel('Judul')).toHaveValue('Esai Logika');
	await expectMarked(page, 'Tugas', 'true');

	await menuLink(page, 'Nilai').click();
	await expectMarked(page, 'Nilai', 'page');
	await page.getByRole('link', { name: 'Pengaturan penilaian' }).click();
	await expect(page.getByRole('heading', { name: 'Pengaturan penilaian' })).toBeVisible();
	await expectMarked(page, 'Nilai', 'true');

	await menuLink(page, 'Materi').click();
	await expectMarked(page, 'Materi', 'page');
	await page.getByRole('link', { name: PDF_NAME, exact: true }).click();
	await expect(page.getByRole('region', { name: 'Isi PDF' })).toBeVisible();
	await expectMarked(page, 'Materi', 'true');
	await page.getByRole('link', { name: 'Kembali ke materi' }).click();
	await expectMarked(page, 'Materi', 'page');

	await page.goto(`/sections/${section.id}/files/${crypto.randomUUID()}`);
	await expect(page.getByRole('heading', { name: 'File tidak ditemukan' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Kembali ke materi' })).toBeVisible();
});

async function widthOf(target: Locator): Promise<number> {
	return (await target.boundingBox())!.width;
}

function sideways(page: Page) {
	return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test('the PDF of a student uses the width of the screen', async ({ page }) => {
	const { section } = await seedPdf(page);
	await signInAsStudent(page, await addSampleStudent(page, section.id));
	const column = title(page).locator('..');
	const sheet = page.getByRole('region', { name: 'Isi PDF' }).locator('figure > div').first();

	await page.setViewportSize(WIDE_SCREEN);
	await page.goto(`/sections/${section.id}`);
	const link = page.getByRole('link', { name: PDF_NAME, exact: true });
	expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(LEAST_TARGET);
	expect(await widthOf(column)).toBe(NARROW_COLUMN);
	await link.click();
	await expect.poll(() => widthOf(sheet)).toBeGreaterThanOrEqual(LEAST_PAGE_WIDTH);
	await expectAccessible(page);

	await page.setViewportSize(BELOW_BREAKPOINT);
	await expect.poll(() => widthOf(column)).toBe(NARROW_COLUMN);
	for (const width of PHONE_WIDTHS) {
		await page.setViewportSize({ width, height: PHONE_HEIGHT });
		await expect.poll(() => widthOf(sheet)).toBeLessThan(width);
		expect(await sideways(page)).toBeLessThanOrEqual(0);
	}
});
