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

const DEVICE_ZONE = 'Etc/GMT+9';
const DEVICE_OFFSET_MINUTES = 540;
const TITLE = 'Esai Logika';
const INSTRUCTIONS = '<script>window.hacked = 1</script>\n**tebal** <b>x</b>\n  - butir';
const DUE = '2090-01-05T02:30';
const DUE_SHOWN = /5 Jan 2090\D+02\.30 WIB/;
const NEW_DUE = '2090-02-10T23:59';
const NEW_DUE_SHOWN = /10 Feb 2090\D+23\.59 WIB/;
const UPLOADS = '**/api/sections/*/files?*';
const NARROWEST_WIDTH = 320;
const NARROW_HEIGHT = 640;

test.use({ timezoneId: DEVICE_ZONE });
test.afterEach(clearCoursework);

function pdf(name: string) {
	return { name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.7\n${name}`) };
}

async function openClass(page: Page): Promise<SampleSection> {
	await signInAsNewLecturer(page);
	return createSampleSection(page);
}

function slot(page: Page, number: number): Locator {
	return page.getByRole('group', { name: `Lampiran ${number}`, exact: true });
}

async function choose(page: Page, number: number, name: string) {
	const chooser = page.waitForEvent('filechooser');
	await slot(page, number).getByRole('button', { name: 'Pilih file' }).click();
	await (await chooser).setFiles(pdf(name));
}

async function attach(page: Page, number: number, name: string) {
	await choose(page, number, name);
	await expect(slot(page, number).getByRole('button', { name: 'Hapus file' })).toBeVisible();
}

function originOf(page: Page) {
	return new URL(page.url()).origin;
}

async function seed(page: Page, section: SampleSection, names: string[]) {
	await page.goto(`/sections/${section.id}`);
	const base = `/api/sections/${section.id}`;
	const headers = { origin: originOf(page), 'content-type': 'application/octet-stream' };
	const fileIds = [];
	for (const name of names) {
		const options = { data: pdf(name).buffer, headers };
		const response = await page.request.post(`${base}/files?name=${name}`, options);
		fileIds.push(((await response.json()) as { file: { id: string } }).file.id);
	}
	const data = { title: TITLE, instructions: '', kind: 'individual', attachmentFileIds: fileIds };
	const created = await page.request.post(`${base}/assignments`, {
		data: { ...data, dueAt: `${DUE}:59.999+07:00` },
		headers: { origin: originOf(page) }
	});
	const { id } = ((await created.json()) as { assignment: { id: string } }).assignment;
	const address = `/sections/${section.id}/assignments/${id}`;
	return { fileIds, address, api: `${base}/assignments/${id}` };
}

function change(page: Page, api: string, data: object) {
	return page.request.patch(api, { data, headers: { origin: originOf(page) } });
}

async function statusOf(page: Page, section: SampleSection, fileId: string) {
	const response = await page.request.get(`/api/sections/${section.id}/files/${fileId}`);
	return response.status();
}

async function expectFacts(page: Page, due: RegExp, state: string) {
	await expect(page.getByRole('heading', { level: 2, name: TITLE, exact: true })).toBeVisible();
	await expect(page.getByRole('definition')).toContainText(['Kelompok', due, state]);
}

async function writeAssignment(page: Page, section: SampleSection) {
	await page.goto(`/sections/${section.id}`);
	await page.getByRole('navigation', { name: 'Menu Kelas' }).getByText('Tugas').click();
	await expect(page.getByText('Belum ada tugas.')).toBeVisible();
	await page.getByRole('link', { name: 'Buat tugas' }).click();
	await page.getByLabel('Judul').fill(TITLE);
	await page.getByLabel('Petunjuk (boleh kosong)').fill(INSTRUCTIONS);
	await page.getByRole('radio', { name: 'Kelompok' }).check();
	await page.getByLabel('Deadline (WIB)').fill(DUE);
	await attach(page, 1, 'soal.pdf');
	await attach(page, 2, 'rubrik.pdf');
	await expectAccessible(page);
	await page.getByRole('button', { name: 'Simpan tugas' }).click();
	await expect(page.getByText(`Tugas ${TITLE} tersimpan.`)).toBeVisible();
}

async function expectVerbatim(page: Page) {
	const shown = page.getByRole('heading', { name: 'Petunjuk' }).locator('+ p');
	expect(await shown.evaluate((element) => element.textContent)).toBe(INSTRUCTIONS);
	expect(await shown.evaluate((element) => (element as HTMLElement).innerText)).toBe(INSTRUCTIONS);
	await expect(shown.locator('*')).toHaveCount(0);
	expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
}

async function changeDeadline(page: Page) {
	await page.getByRole('link', { name: 'Ubah tugas' }).click();
	await expect(page.getByLabel('Deadline (WIB)')).toHaveValue(DUE);
	await expect(page.getByLabel('Petunjuk (boleh kosong)')).toHaveValue(INSTRUCTIONS);
	await expectAccessible(page);
	await page.getByLabel('Deadline (WIB)').fill(NEW_DUE);
	await page.getByRole('button', { name: 'Simpan tugas' }).click();
	await expectFacts(page, NEW_DUE_SHOWN, 'Dibuka');
}

async function closeAndReopen(page: Page, student: Page) {
	await page.getByRole('button', { name: 'Tutup tugas' }).click();
	const dialog = page.getByRole('dialog', { name: `Tutup ${TITLE}?` });
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Tutup tugas' }).click();
	await expectFacts(page, NEW_DUE_SHOWN, 'Ditutup');
	await expect(page.getByRole('button', { name: 'Buka lagi' })).toBeFocused();
	await student.reload();
	await expectFacts(student, NEW_DUE_SHOWN, 'Ditutup');
	await page.getByRole('button', { name: 'Buka lagi' }).click();
	await expectFacts(page, NEW_DUE_SHOWN, 'Dibuka');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await student.reload();
	await expectFacts(student, NEW_DUE_SHOWN, 'Dibuka');
}

test('a student sees each change the lecturer makes, in WIB', async ({ page, browser }) => {
	const section = await openClass(page);
	const student = await addSampleStudent(page, section.id);
	expect(await page.evaluate(() => new Date().getTimezoneOffset())).toBe(DEVICE_OFFSET_MINUTES);
	await writeAssignment(page, section);
	await expectFacts(page, DUE_SHOWN, 'Dibuka');
	await expectVerbatim(page);
	await expectAccessible(page);
	const stored = await page.request.get(`/api/sections/${section.id}/assignments`);
	expect(await stored.text()).toContain('2090-01-04T19:30:59.999Z');
	const context = await browser.newContext({ viewport: page.viewportSize() });
	const reader = await context.newPage();
	await signInAsStudent(reader, student);
	await reader.goto(`/sections/${section.id}/assignments`);
	await expect(reader.getByRole('definition')).toContainText(['Kelompok', DUE_SHOWN, 'Dibuka']);
	await expect(reader.getByRole('link', { name: 'Buat tugas' })).toHaveCount(0);
	await expectAccessible(reader);
	await reader.getByRole('link', { name: TITLE }).click();
	await expectFacts(reader, DUE_SHOWN, 'Dibuka');
	await expectVerbatim(reader);
	await expect(reader.getByRole('link', { name: 'Ubah tugas' })).toHaveCount(0);
	await expect(reader.getByRole('button', { name: 'Tutup tugas' })).toHaveCount(0);
	const download = reader.waitForEvent('download');
	await reader.getByRole('link', { name: 'Unduh rubrik.pdf' }).click();
	expect((await download).suggestedFilename()).toBe('rubrik.pdf');
	await expectAccessible(reader);
	await changeDeadline(page);
	await reader.reload();
	await expectFacts(reader, NEW_DUE_SHOWN, 'Dibuka');
	await closeAndReopen(page, reader);
	const detail = reader.url();
	await reader.goto(`${detail}/edit`);
	await expect(reader).toHaveURL(detail);
	await reader.goto(`/sections/${section.id}/assignments/new`);
	await expect(reader).toHaveURL(new RegExp('/assignments$'));
	await context.close();
});

async function saveDuringUpload(page: Page) {
	const gate = Promise.withResolvers<void>();
	await page.route(UPLOADS, async (route) => {
		await gate.promise;
		await route.continue();
	});
	await choose(page, 1, 'soal.pdf');
	await page.getByRole('button', { name: 'Simpan tugas' }).click();
	await expect(page.getByText('Tunggu sampai unggahan selesai.')).toBeVisible();
	await expect(slot(page, 1).getByRole('button', { name: 'Pilih file' })).toBeFocused();
	gate.resolve();
	await expect(slot(page, 1).getByRole('button', { name: 'Hapus file' })).toBeVisible();
	await expect(page.getByText('Tunggu sampai unggahan selesai.')).toHaveCount(0);
}

test('a failed save keeps what was typed and focuses the wrong field', async ({ page }) => {
	const section = await openClass(page);
	await page.goto(`/sections/${section.id}/assignments/new`);
	const title = page.getByLabel('Judul');
	const instructions = page.getByLabel('Petunjuk (boleh kosong)');
	const due = page.getByLabel('Deadline (WIB)');
	const save = page.getByRole('button', { name: 'Simpan tugas' });
	await save.click();
	await expect(title).toBeFocused();
	await expect(title).toHaveAccessibleDescription('Isi judul.');
	await title.fill(TITLE);
	await instructions.fill('Baris satu');
	await save.click();
	await expect(due).toBeFocused();
	await expect(page.getByText('Isi tanggal dan jam deadline.')).toBeVisible();
	await due.fill('2000-01-01T10:00');
	await save.click();
	await expect(page.getByText('Deadline harus di masa depan.')).toBeVisible();
	await expect(due).toBeFocused();
	await expectAccessible(page);
	await expect(title).toHaveValue(TITLE);
	await expect(instructions).toHaveValue('Baris satu');
	await instructions.fill('a'.repeat(10_001));
	await due.fill(DUE);
	await save.click();
	await expect(instructions).toBeFocused();
	await expect(page.getByText('Petunjuk paling panjang 10.000 karakter.')).toBeVisible();
	await instructions.fill('Baris satu');
	await saveDuringUpload(page);
	await page.route('**/assignments', (route) => route.abort());
	await save.click();
	await expect(page.getByRole('alert')).toContainText('Tidak ada sambungan ke server.');
	await expect(title).toHaveValue(TITLE);
	await expect(due).toHaveValue(DUE);
	await page.unroute('**/assignments');
	const error = { code: 'assignment_has_submissions', status: 409, message: '', fields: [] };
	await page.route('**/assignments', (route) => route.fulfill({ status: 409, json: { error } }));
	const group = page.getByRole('radio', { name: 'Kelompok' });
	await group.check();
	await save.click();
	await expect(group).toBeFocused();
	await expect(group).toHaveAccessibleDescription(/sudah ada jawaban/);
	await expect(title).toHaveValue(TITLE);
});

test('a removed attachment is deleted on save, an unsaved upload on leaving', async ({ page }) => {
	const section = await openClass(page);
	const { fileIds, address } = await seed(page, section, ['lama.pdf', 'tetap.pdf']);
	await page.goto(`${address}/edit`);
	await page.getByRole('button', { name: 'Hapus lama.pdf' }).click();
	await expect(slot(page, 2).getByRole('button', { name: 'Pilih file' })).toBeFocused();
	expect(await statusOf(page, section, fileIds[0]!)).toBe(200);
	await page.getByRole('button', { name: 'Simpan tugas' }).click();
	await expect(page.getByRole('link', { name: 'Unduh tetap.pdf' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Unduh lama.pdf' })).toHaveCount(0);
	expect(await statusOf(page, section, fileIds[0]!)).toBe(404);
	expect(await statusOf(page, section, fileIds[1]!)).toBe(200);
	await page.getByRole('link', { name: 'Ubah tugas' }).click();
	await attach(page, 2, 'baru.pdf');
	await attach(page, 3, 'lagi.pdf');
	await expect(slot(page, 4)).toHaveCount(0);
	const deleted: number[] = [];
	page.on('response', (response) => {
		if (response.request().method() === 'DELETE') deleted.push(response.status());
	});
	await page.getByRole('link', { name: 'Batal' }).click();
	await expect.poll(() => deleted).toEqual([204, 204]);
});

test('an attachment removed elsewhere is reported and nothing typed is lost', async ({ page }) => {
	const section = await openClass(page);
	const { address, api } = await seed(page, section, ['lama.pdf']);
	await page.goto(`${address}/edit`);
	await page.getByLabel('Judul').fill('Judul baru');
	await attach(page, 2, 'baru.pdf');
	await change(page, api, { attachmentFileIds: [] });
	await page.getByRole('button', { name: 'Simpan tugas' }).click();
	await expect(page.getByText(/sudah dipakai atau dihapus/)).toBeVisible();
	await expect(slot(page, 1).getByRole('button', { name: 'Pilih file' })).toBeFocused();
	await expect(page.getByRole('button', { name: 'Hapus lama.pdf' })).toHaveCount(0);
	await expect(page.getByLabel('Judul')).toHaveValue('Judul baru');
	await page.getByRole('button', { name: 'Simpan tugas' }).click();
	await expect(page.getByRole('heading', { level: 2, name: 'Judul baru' })).toBeVisible();
});

async function expectFits(page: Page) {
	const width = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(width).toBe(NARROWEST_WIDTH);
	await expectAccessible(page);
}

test('the list, the assignment and its form fit the narrowest width', async ({ page }) => {
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: NARROW_HEIGHT });
	const section = await openClass(page);
	const long = 'panjang'.repeat(15);
	const { address, api } = await seed(page, section, [`${long}.pdf`]);
	await change(page, api, { title: long, instructions: long });
	for (const path of [`/sections/${section.id}/assignments`, address, `${address}/edit`]) {
		await page.goto(path);
		await expect(page.getByText(long).first()).toBeVisible();
		await expectFits(page);
	}
	await page.goto(`/sections/${section.id}/assignments/00000000-0000-4000-8000-00000000dead`);
	await expect(page.getByText('Tugas ini tidak ada di Kelas ini.')).toBeVisible();
	await expectFits(page);
});
