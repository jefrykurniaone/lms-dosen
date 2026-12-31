import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	signInAsNewLecturer,
	signInAsStudent,
	type SampleSection
} from './classroom.ts';
import { expectDownloadName } from './download.ts';
import { useLanguage } from './header.ts';

const UPLOADS = '**/api/sections/*/files?*';
const NAME = 'Bab 1 ringkasan Ünsur α.pdf';
const TITLE = 'Bab 1 ringkasan Ünsur α';
const PDF_BYTES = 2_000_000;
const TOO_LARGE_BYTES = 25_000_001;
const NARROWEST_WIDTH = 320;
const NARROW_HEIGHT = 640;

const REFUSALS = [
	{
		code: 'length_required',
		status: 411,
		id: /Ukuran file tidak terkirim/,
		en: /size of the file/
	},
	{ code: 'file_too_large', status: 413, id: /terlalu besar/, en: /too large/ },
	{ code: 'file_content_mismatch', status: 422, id: /tidak cocok/, en: /does not match/ },
	{ code: 'upload_limit_reached', status: 429, id: /Batas unggahan hari ini/, en: /for today/ },
	{ code: 'storage_full', status: 409, id: /sudah penuh/, en: /storage of the app is full/ },
	{ code: 'request_failed', status: 408, id: /terlalu lama/, en: /took too long/ }
];

function pdf(bytes = PDF_BYTES) {
	const buffer = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(bytes)]).subarray(0, bytes);
	return { name: NAME, mimeType: 'application/pdf', buffer };
}

async function openForm(page: Page, add = 'Tambah materi'): Promise<Locator> {
	await page.getByRole('button', { name: add }).click();
	const dialog = page.getByRole('dialog', { name: add });
	await expect(dialog).toBeVisible();
	return dialog;
}

async function chooseFile(
	page: Page,
	dialog: Locator,
	file: ReturnType<typeof pdf>,
	button = /^(Pilih|Ganti) file$/
) {
	const chooser = page.waitForEvent('filechooser');
	await dialog.getByRole('button', { name: button }).click();
	await (await chooser).setFiles(file);
}

async function openClass(page: Page): Promise<SampleSection> {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	await page.goto(`/sections/${section.id}`);
	return section;
}

async function holdUploads(page: Page) {
	const gate = Promise.withResolvers<void>();
	await page.route(UPLOADS, async (route: Route) => {
		await gate.promise;
		await route.continue();
	});
	return gate;
}

function uploaded(dialog: Locator) {
	return expect(dialog.getByRole('button', { name: 'Hapus file' })).toBeVisible();
}

test.afterEach(clearCoursework);

test('a student of the class downloads exactly what the lecturer saved', async ({ page }) => {
	const section = await openClass(page);
	const student = await addSampleStudent(page, section.id);
	const file = pdf();
	const dialog = await openForm(page);
	await expectAccessible(page);

	await chooseFile(page, dialog, file);
	await uploaded(dialog);
	await expect(dialog.getByLabel('Judul')).toHaveValue(TITLE);
	await dialog.getByRole('button', { name: 'Simpan materi' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByText(`Materi ${TITLE} tersimpan.`)).toBeVisible();
	await expect(page.getByRole('heading', { level: 3, name: TITLE })).toBeVisible();
	await expectAccessible(page);

	await signInAsStudent(page, student);
	await page.goto(`/sections/${section.id}`);
	await expect(page.getByRole('heading', { level: 3, name: TITLE })).toBeVisible();
	await expect(page.getByText('PDF, 2 MB')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Tambah materi' })).toHaveCount(0);
	await expectAccessible(page);
	const download = page.waitForEvent('download');
	await page.getByRole('link', { name: `Unduh ${NAME}` }).click();
	const received = await download;
	expectDownloadName(received, NAME);
	expect(readFileSync(await received.path()).equals(file.buffer)).toBe(true);
});

test('a broken connection keeps the title and the upload can be retried', async ({ page }) => {
	await openClass(page);
	const dialog = await openForm(page);
	await page.route(UPLOADS, (route) => route.abort('connectionfailed'));
	await dialog.getByLabel('Judul').fill('Pertemuan pertama');

	await chooseFile(page, dialog, pdf());
	await expect(dialog.getByRole('alert').first()).toHaveText(
		'Unggahan terputus. Periksa internet Anda, lalu coba lagi.'
	);
	await expect(dialog.getByLabel('Judul')).toHaveValue('Pertemuan pertama');
	await expectAccessible(page);

	await page.unroute(UPLOADS);
	await dialog.getByRole('button', { name: 'Coba lagi' }).click();
	await uploaded(dialog);
	await expect(dialog.getByRole('button', { name: 'Ganti file' })).toBeFocused();
	await expect(dialog.getByLabel('Judul')).toHaveValue('Pertemuan pertama');
});

test('a running upload is readable, can be cancelled and blocks saving', async ({ page }) => {
	await openClass(page);
	const dialog = await openForm(page);
	const gate = await holdUploads(page);

	await chooseFile(page, dialog, pdf());
	await expect(dialog.getByRole('progressbar', { name: `Mengunggah ${NAME}` })).toBeVisible();
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Simpan materi' }).click();
	await expect(dialog.getByText('Tunggu sampai unggahan selesai.')).toBeVisible();

	await dialog.getByRole('button', { name: 'Batalkan unggahan' }).click();
	await expect(dialog.getByRole('button', { name: 'Pilih file' })).toBeFocused();
	await expect(dialog.getByRole('progressbar')).toHaveCount(0);
	await expect(dialog.getByRole('group').getByRole('status')).toHaveText('Unggahan dibatalkan.');
	gate.resolve();
});

test('the progress is not announced percent by percent', async ({ page }) => {
	await openClass(page);
	const dialog = await openForm(page);
	const status = dialog.getByRole('group').getByRole('status');
	await status.evaluate((region) => {
		const heard: string[] = [];
		Object.assign(window, { heard });
		new MutationObserver(() => heard.push(region.textContent ?? '')).observe(region, {
			childList: true,
			characterData: true,
			subtree: true
		});
	});

	await chooseFile(page, dialog, pdf());
	await uploaded(dialog);

	await expect(status).toHaveText(`${NAME} selesai diunggah.`);
	const heard = await page.evaluate(() => (window as unknown as { heard: string[] }).heard);
	expect(heard).toEqual([`Mengunggah ${NAME}`, `${NAME} selesai diunggah.`]);
});

test('a stored file that is not saved is deleted', async ({ page }) => {
	const section = await openClass(page);
	const dialog = await openForm(page);
	const deleted = () =>
		page.waitForResponse((response) => response.request().method() === 'DELETE');

	await chooseFile(page, dialog, pdf());
	await uploaded(dialog);
	const removed = deleted();
	await dialog.getByRole('button', { name: 'Hapus file' }).click();
	expect((await removed).status()).toBe(204);
	await expect(dialog.getByRole('button', { name: 'Pilih file' })).toBeFocused();

	await chooseFile(page, dialog, pdf());
	await uploaded(dialog);
	const closed = deleted();
	await dialog.getByRole('button', { name: 'Batal' }).click();
	expect((await closed).status()).toBe(204);

	const listed = await page.request.get(`/api/sections/${section.id}/materials`);
	expect(await listed.json()).toEqual({ materials: [] });
});

test('the browser refuses a file before it sends anything', async ({ page }) => {
	await openClass(page);
	const dialog = await openForm(page);
	let sent = 0;
	await page.route(UPLOADS, (route) => ((sent += 1), route.abort()));
	const problem = dialog.getByRole('alert').first();
	const missing = dialog.getByText('Pilih file dulu.');
	const chooser = dialog.getByRole('button', { name: 'Pilih file' });
	await dialog.getByRole('button', { name: 'Simpan materi' }).click();
	await expect(missing).toBeVisible();
	await expect(chooser).toHaveAccessibleDescription(/Pilih file dulu\./);

	await chooseFile(page, dialog, { ...pdf(1000), name: 'catatan.zip' });
	await expect(problem).toHaveText(/Jenis file ini tidak bisa diunggah/);
	await chooseFile(page, dialog, pdf(TOO_LARGE_BYTES));
	await expect(problem).toHaveText('File terlalu besar. Paling besar 25 MB.');
	await chooseFile(page, dialog, pdf(0));
	await expect(problem).toHaveText('File ini kosong. Pilih file lain.');
	await expect(dialog.getByRole('button', { name: 'Coba lagi' })).toHaveCount(0);
	await dialog.getByRole('button', { name: 'Simpan materi' }).click();
	await expect(chooser).toBeFocused();
	await expect(problem).toHaveText('File ini kosong. Pilih file lain.');
	await expect(missing).toHaveCount(0);
	await expect(chooser).toHaveAccessibleDescription(/File ini kosong\. Pilih file lain\.$/);
	await expectAccessible(page);
	expect(sent).toBe(0);
});

test('every refusal of the server has its own words in both languages', async ({ page }) => {
	await openClass(page);
	for (const language of ['id', 'en'] as const) {
		if (language === 'en') await useLanguage(page, 'English');
		const dialog = await openForm(page, language === 'id' ? 'Tambah materi' : 'Add material');
		for (const refusal of REFUSALS) {
			const { code, status } = refusal;
			const error = { code, status, message: code, fields: [] };
			await page.route(UPLOADS, (route) => route.fulfill({ status, json: { error } }));
			await chooseFile(page, dialog, pdf(1000), /^(Pilih|Choose) file$/);
			await expect(dialog.getByRole('alert').first()).toHaveText(refusal[language]);
			await page.unroute(UPLOADS);
		}
		await page.keyboard.press('Escape');
		await expect(dialog).toHaveCount(0);
	}
});

test('a failed save keeps the file and the title', async ({ page }) => {
	await openClass(page);
	const dialog = await openForm(page);
	await chooseFile(page, dialog, pdf());
	await uploaded(dialog);
	await dialog.getByLabel('Judul').fill('');
	await dialog.getByRole('button', { name: 'Simpan materi' }).click();
	await expect(dialog.getByLabel('Judul')).toBeFocused();
	await expect(dialog.getByText('Isi judul.')).toBeVisible();

	await dialog.getByLabel('Judul').fill('Pertemuan kedua');
	await page.route('**/materials', (route) => route.abort());
	await dialog.getByRole('button', { name: 'Simpan materi' }).click();
	await expect(dialog.getByText(/Tidak ada sambungan ke server/)).toBeVisible();
	await expect(dialog.getByLabel('Judul')).toHaveValue('Pertemuan kedua');
	await uploaded(dialog);

	await page.unroute('**/materials');
	await dialog.getByRole('button', { name: 'Simpan materi' }).click();
	await expect(page.getByRole('heading', { level: 3, name: 'Pertemuan kedua' })).toBeVisible();
});

test('the materials and the form fit the narrowest width', async ({ page }) => {
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: NARROW_HEIGHT });
	await openClass(page);
	const dialog = await openForm(page);
	const long = { ...pdf(), name: `${'panjang'.repeat(20)}.pdf` };
	await chooseFile(page, dialog, long);
	await uploaded(dialog);
	const overflow = () => dialog.evaluate((box) => box.scrollWidth - box.clientWidth);
	expect(await overflow()).toBe(0);
	await dialog.getByRole('button', { name: 'Simpan materi' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('link', { name: `Unduh ${long.name}` })).toBeVisible();
	const width = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(width).toBe(NARROWEST_WIDTH);
	await expectAccessible(page);
});
