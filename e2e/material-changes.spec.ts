import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	signInAsNewLecturer,
	signInAsStudent,
	type SampleSection
} from './classroom.ts';

type Material = { id: string; title: string; file: { id: string } };

const TITLES = ['Satu', 'Dua', 'Tiga'];
const REPLACEMENT = 'Versi baru.pdf';
const NARROWEST_WIDTH = 320;
const NARROW_HEIGHT = 640;
const LONG_TITLE = 'panjang'.repeat(20);

function pdf(text: string) {
	return Buffer.from(`%PDF-1.7\n${text}`);
}

function originOf(): string {
	return new URL(String(test.info().project.use.baseURL)).origin;
}

async function addMaterial(page: Page, sectionId: string, title: string): Promise<Material> {
	const headers = { origin: originOf() };
	const uploaded = await page.request.post(`/api/sections/${sectionId}/files?name=${title}.pdf`, {
		data: pdf(title),
		headers: { ...headers, 'content-type': 'application/octet-stream' }
	});
	const { file } = (await uploaded.json()) as { file: { id: string } };
	const response = await page.request.post(`/api/sections/${sectionId}/materials`, {
		data: { title, fileId: file.id },
		headers
	});
	expect(response.status()).toBe(201);
	return ((await response.json()) as { material: Material }).material;
}

function deleteElsewhere(page: Page, sectionId: string, { id }: Material) {
	return page.request.delete(`/api/sections/${sectionId}/materials/${id}`, {
		headers: { origin: originOf(), 'content-type': 'application/json' }
	});
}

async function openClass(page: Page, titles = TITLES) {
	await signInAsNewLecturer(page);
	const section: SampleSection = await createSampleSection(page);
	const added: Material[] = [];
	for (const title of titles) added.push(await addMaterial(page, section.id, title));
	await page.goto(`/sections/${section.id}`);
	await expect(titlesOf(page)).toHaveText(titles);
	return { section, added };
}

function titlesOf(page: Page) {
	return page.getByRole('heading', { level: 3 });
}

function listHeading(page: Page) {
	return page.getByRole('heading', { level: 2, name: 'Materi', exact: true });
}

function action(page: Page, title: string, name: string) {
	const heading = page.getByRole('heading', { level: 3, name: title, exact: true });
	const row = page.getByRole('listitem').filter({ has: heading });
	return row.getByRole('button', { name, exact: true });
}

async function openEdit(page: Page, title: string) {
	await action(page, title, 'Ubah').press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Ubah materi' });
	await expect(dialog).toBeVisible();
	return dialog;
}

async function chooseReplacement(page: Page) {
	const dialog = page.getByRole('dialog', { name: 'Ubah materi' });
	const chooser = page.waitForEvent('filechooser');
	await dialog.getByRole('button', { name: 'Pilih file' }).click();
	const file = { name: REPLACEMENT, mimeType: 'application/pdf', buffer: pdf('pengganti') };
	await (await chooser).setFiles(file);
	await expect(dialog.getByRole('button', { name: 'Hapus file' })).toBeVisible();
}

function statusOfFile(page: Page, sectionId: string, fileId: string) {
	return page.request
		.get(`/api/sections/${sectionId}/files/${fileId}`)
		.then((response) => response.status());
}

async function downloadedText(page: Page, name: string) {
	const download = page.waitForEvent('download');
	await page.getByRole('link', { name: `Unduh ${name}` }).click();
	return readFileSync(await (await download).path(), 'utf8');
}

test.afterEach(clearCoursework);

test('the lecturer renames a material and replaces its file', async ({ page }) => {
	const { section, added } = await openClass(page);
	await expectAccessible(page);

	const renaming = await openEdit(page, 'Satu');
	await expect(renaming.getByLabel('Judul')).toHaveValue('Satu');
	await expectAccessible(page);
	await page.keyboard.press('Escape');
	await expect(action(page, 'Satu', 'Ubah')).toBeFocused();

	const dialog = await openEdit(page, 'Satu');
	await dialog.getByLabel('Judul').fill('');
	await dialog.getByLabel('Judul').press('Enter');
	await expect(dialog.getByText('Isi judul.')).toBeVisible();
	await dialog.getByLabel('Judul').fill('Pengantar');
	await dialog.getByLabel('Judul').press('Enter');
	await expect(page.getByText('Materi Pengantar tersimpan.')).toBeVisible();
	await expect(titlesOf(page)).toHaveText(['Pengantar', 'Dua', 'Tiga']);
	await expect(action(page, 'Pengantar', 'Ubah')).toBeFocused();

	await openEdit(page, 'Dua');
	await chooseReplacement(page);
	await expectAccessible(page);
	await page.getByRole('button', { name: 'Simpan materi' }).click();
	await expect(page.getByRole('link', { name: `Unduh ${REPLACEMENT}` })).toBeVisible();
	await expect(titlesOf(page)).toHaveText(['Pengantar', 'Dua', 'Tiga']);
	await expect(action(page, 'Dua', 'Ubah')).toBeFocused();
	expect(await statusOfFile(page, section.id, added[1]!.file.id)).toBe(404);
	expect(await downloadedText(page, REPLACEMENT)).toContain('pengganti');
});

test('three materials are reordered by keyboard, one is deleted, a student sees it', async ({
	page
}) => {
	const { section } = await openClass(page);
	const student = await addSampleStudent(page, section.id);

	await action(page, 'Satu', 'Turunkan').focus();
	await page.keyboard.press('Enter');
	await expect(page.getByText('Satu sekarang di urutan 2 dari 3.')).toBeAttached();
	await expect(action(page, 'Satu', 'Turunkan')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.getByText('Satu sekarang di urutan 3 dari 3.')).toBeAttached();
	await expect(action(page, 'Satu', 'Turunkan')).toBeFocused();
	await expect(action(page, 'Satu', 'Turunkan')).toHaveAttribute('aria-disabled', 'true');
	await action(page, 'Tiga', 'Naikkan').press('Enter');
	await expect(page.getByText('Tiga sekarang di urutan 1 dari 3.')).toBeAttached();
	await expect(action(page, 'Tiga', 'Naikkan')).toBeFocused();
	await expect(titlesOf(page)).toHaveText(['Tiga', 'Dua', 'Satu']);
	await expectAccessible(page);

	await action(page, 'Dua', 'Hapus').press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Hapus materi Dua?' });
	await expect(dialog).toContainText('tidak bisa dikembalikan');
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Batal' }).press('Enter');
	await expect(action(page, 'Dua', 'Hapus')).toBeFocused();
	await action(page, 'Dua', 'Hapus').press('Enter');
	await dialog.getByRole('button', { name: 'Hapus', exact: true }).press('Enter');
	await expect(page.getByText('Materi Dua dihapus.')).toBeVisible();
	await expect(titlesOf(page)).toHaveText(['Tiga', 'Satu']);
	await expect(listHeading(page)).toBeFocused();

	await signInAsStudent(page, student);
	await page.goto(`/sections/${section.id}`);
	await expect(titlesOf(page)).toHaveText(['Tiga', 'Satu']);
	for (const name of ['Naikkan', 'Turunkan', 'Ubah', 'Hapus']) {
		await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
	}
});

test('a list that changed elsewhere is loaded again instead of reordered', async ({ page }) => {
	const { section } = await openClass(page);
	await addMaterial(page, section.id, 'Empat');

	await action(page, 'Satu', 'Turunkan').press('Enter');

	await expect(page.getByText(/Daftar materi sudah berubah di tempat lain/)).toBeVisible();
	await expect(titlesOf(page)).toHaveText(['Satu', 'Dua', 'Tiga', 'Empat']);
	await expect(action(page, 'Satu', 'Turunkan')).toBeFocused();
	await expectAccessible(page);
});

test('a replacement that does not arrive leaves the old file open', async ({ page }) => {
	const { section, added } = await openClass(page, ['Satu']);
	const dialog = await openEdit(page, 'Satu');
	await chooseReplacement(page);
	await page.route('**/materials/*', (route) => route.abort());
	await dialog.getByRole('button', { name: 'Simpan materi' }).click();
	await expect(dialog.getByText(/Tidak ada sambungan ke server/)).toBeVisible();

	const discarded = page.waitForResponse((response) => response.request().method() === 'DELETE');
	await dialog.getByRole('button', { name: 'Batal' }).click();

	expect((await discarded).status()).toBe(204);
	await expect(action(page, 'Satu', 'Ubah')).toBeFocused();
	expect(await statusOfFile(page, section.id, added[0]!.file.id)).toBe(200);
});

test('a material deleted elsewhere is reported and focus goes to the list', async ({ page }) => {
	const { section, added } = await openClass(page);
	const dialog = await openEdit(page, 'Satu');
	await deleteElsewhere(page, section.id, added[0]!);
	await dialog.getByRole('button', { name: 'Simpan materi' }).click();
	await expect(dialog.getByText('Materi ini sudah dihapus.')).toBeVisible();
	await expect(titlesOf(page)).toHaveText(['Dua', 'Tiga']);
	await page.keyboard.press('Escape');
	await expect(listHeading(page)).toBeFocused();

	await action(page, 'Dua', 'Hapus').press('Enter');
	await deleteElsewhere(page, section.id, added[1]!);
	const removal = page.getByRole('dialog', { name: 'Hapus materi Dua?' });
	await removal.getByRole('button', { name: 'Hapus', exact: true }).click();
	await expect(removal.getByText('Materi ini sudah dihapus.')).toBeVisible();
	await expect(titlesOf(page)).toHaveText(['Tiga']);
	await page.keyboard.press('Escape');
	await expect(listHeading(page)).toBeFocused();
});

test('the actions and both dialogs fit the narrowest width', async ({ page }) => {
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: NARROW_HEIGHT });
	await openClass(page, [LONG_TITLE, 'Dua']);
	const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
	const overflow = () =>
		page.getByRole('dialog').evaluate((box) => box.scrollWidth - box.clientWidth);
	expect(await pageWidth()).toBe(NARROWEST_WIDTH);
	await expectAccessible(page);

	await openEdit(page, LONG_TITLE);
	expect(await overflow()).toBe(0);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toHaveCount(0);

	await action(page, LONG_TITLE, 'Hapus').press('Enter');
	await expect(page.getByRole('dialog')).toBeVisible();
	expect(await overflow()).toBe(0);
	await expectAccessible(page);
});
