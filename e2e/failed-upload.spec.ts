import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import { clearCoursework, createSampleSection, signInAsNewLecturer } from './classroom.ts';

const UPLOADS = '**/api/sections/*/files?*';
const INTERRUPTED = 'Unggahan terputus. Periksa internet Anda, lalu coba lagi.';
const UNSUPPORTED = /Jenis file ini tidak bisa diunggah/;
const NOT_SAVED =
	'File ini tidak ikut tersimpan. Coba lagi, pilih file lain, atau hapus pilihannya.';
const REFUSED_NOT_SAVED = 'File ini tidak ikut tersimpan. Pilih file lain, atau hapus pilihannya.';
const DESCRIBED_AS_NOT_SAVED = /File ini tidak ikut tersimpan\./;
const HELD = 'Belum disimpan. Selesaikan dulu unggahan yang bermasalah di atas.';
const NARROWEST_WIDTH = 320;
const CHOOSE = /^(Pilih|Ganti) file$/;
const OLD_TITLE = 'Pengantar';
const NEW_TITLE = 'Pengantar baru';
const OLD_FILE = 'lama.pdf';
const NEW_FILE = 'pengganti.pdf';
const REFUSED_FILE = 'catatan.zip';
const ASSIGNMENT = 'Esai Logika';
const NEW_ASSIGNMENT = 'Esai Logika baru';
const DUE = '2090-01-05T02:30';

test.afterEach(clearCoursework);

function pdf(name: string) {
	return { name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.7\n${name}`) };
}

function originOf(): string {
	return new URL(String(test.info().project.use.baseURL)).origin;
}

async function store(page: Page, sectionId: string, name: string): Promise<string> {
	const response = await page.request.post(`/api/sections/${sectionId}/files?name=${name}`, {
		data: pdf(name).buffer,
		headers: { origin: originOf(), 'content-type': 'application/octet-stream' }
	});
	return ((await response.json()) as { file: { id: string } }).file.id;
}

async function create(page: Page, path: string, data: object): Promise<string> {
	const response = await page.request.post(path, { data, headers: { origin: originOf() } });
	expect(response.status()).toBe(201);
	const [record] = Object.values((await response.json()) as Record<string, { id: string }>);
	return String(record?.id);
}

function sent(page: Page, method: string) {
	const requests: Request[] = [];
	page.on('request', (request) => {
		if (request.method() === method && !request.url().includes('/files?')) requests.push(request);
	});
	return requests;
}

async function choose(page: Page, picker: Locator, name: string) {
	const chooser = page.waitForEvent('filechooser');
	await picker.getByRole('button', { name: CHOOSE }).click();
	await (await chooser).setFiles(pdf(name));
}

async function chooseStored(page: Page, picker: Locator, name: string) {
	await choose(page, picker, name);
	await expect(picker.getByRole('button', { name: 'Ganti file' })).toBeVisible();
}

async function chooseBroken(page: Page, picker: Locator, name: string) {
	await page.route(UPLOADS, (route) => route.abort('connectionfailed'));
	await choose(page, picker, name);
	await expect(picker.getByRole('alert')).toHaveText(INTERRUPTED);
	await page.unroute(UPLOADS);
}

async function chooseRefused(page: Page, picker: Locator) {
	await choose(page, picker, REFUSED_FILE);
	await expect(picker.getByRole('alert')).toHaveText(UNSUPPORTED);
}

function held(page: Page): Locator {
	return page.getByRole('alert').filter({ hasText: HELD });
}

async function retry(picker: Locator) {
	await picker.getByRole('button', { name: 'Coba lagi' }).click();
	await expect(picker.getByRole('button', { name: 'Ganti file' })).toBeVisible();
	await expect(picker.getByText(NOT_SAVED)).toHaveCount(0);
	await expect(held(picker.page())).toHaveCount(0);
}

async function remove(picker: Locator) {
	await picker.getByRole('button', { name: 'Hapus file' }).click();
	await expect(picker.getByRole('button', { name: 'Pilih file' })).toBeFocused();
	await expect(picker.getByText(NOT_SAVED)).toHaveCount(0);
	await expect(picker.getByText(REFUSED_NOT_SAVED)).toHaveCount(0);
	await expect(picker.getByRole('alert')).toHaveCount(0);
	await expect(picker.getByRole('button', { name: 'Coba lagi' })).toHaveCount(0);
	await expect(picker.getByRole('button', { name: 'Hapus file' })).toHaveCount(0);
}

async function expectHeld(picker: Locator, save: Locator, explanation = NOT_SAVED) {
	const chooser = picker.getByRole('button', { name: 'Pilih file' });
	await expect(picker.getByText(explanation)).toBeVisible();
	await expect(chooser).toHaveAccessibleDescription(DESCRIBED_AS_NOT_SAVED);
	await expect(held(picker.page())).toHaveCount(0);
	await save.click();
	await expect(held(picker.page())).toBeVisible();
	await expect(chooser).toBeFocused();
}

async function editMaterial(page: Page) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const fileId = await store(page, section.id, OLD_FILE);
	const address = `/api/sections/${section.id}/materials`;
	await create(page, address, { title: OLD_TITLE, fileId });
	await page.goto(`/sections/${section.id}`);
	await page.getByRole('button', { name: 'Ubah', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Ubah materi' });
	await dialog.getByLabel('Judul').fill(NEW_TITLE);
	const stored = async () => {
		const listed = await page.request.get(address);
		const { materials } = (await listed.json()) as { materials: [Material] };
		const [{ title, file }] = materials;
		return { title, fileId: file.id, fileName: file.name };
	};
	const save = dialog.getByRole('button', { name: 'Simpan materi' });
	return { fileId, dialog, picker: dialog.getByRole('group'), save, stored };
}

type Material = { title: string; file: { id: string; name: string } };

test('a failed replacement holds the save until a retry stores it', async ({ page }) => {
	const { dialog, picker, save, stored } = await editMaterial(page);
	const patches = sent(page, 'PATCH');

	await chooseBroken(page, picker, NEW_FILE);
	await expectHeld(picker, save);
	await expect(dialog.getByLabel('Judul')).toHaveValue(NEW_TITLE);
	await expectAccessible(page);
	await retry(picker);
	await save.click();

	await expect(dialog).toHaveCount(0);
	expect(patches).toHaveLength(1);
	expect(await stored()).toMatchObject({ title: NEW_TITLE, fileName: NEW_FILE });
});

test('removing a failed replacement saves the title alone', async ({ page }) => {
	const { fileId, dialog, picker, save, stored } = await editMaterial(page);
	const patches = sent(page, 'PATCH');

	await chooseBroken(page, picker, NEW_FILE);
	await expectHeld(picker, save);
	await remove(picker);
	await expect(held(page)).toHaveCount(0);
	await save.click();

	await expect(dialog).toHaveCount(0);
	expect(patches.map((request): unknown => request.postDataJSON())).toEqual([{ title: NEW_TITLE }]);
	expect(await stored()).toEqual({ title: NEW_TITLE, fileId, fileName: OLD_FILE });
});

test('a replacement the browser refuses holds the save until another is chosen', async ({
	page
}) => {
	const { dialog, picker, save, stored } = await editMaterial(page);
	const patches = sent(page, 'PATCH');

	await chooseRefused(page, picker);
	await expectHeld(picker, save, REFUSED_NOT_SAVED);
	await expect(picker.getByRole('button', { name: 'Coba lagi' })).toHaveCount(0);
	await expectAccessible(page);
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: page.viewportSize()!.height });
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(NARROWEST_WIDTH);
	await chooseStored(page, picker, NEW_FILE);
	await expect(picker.getByText(REFUSED_NOT_SAVED)).toHaveCount(0);
	await expect(held(page)).toHaveCount(0);
	await save.click();

	await expect(dialog).toHaveCount(0);
	expect(patches).toHaveLength(1);
	expect(await stored()).toMatchObject({ title: NEW_TITLE, fileName: NEW_FILE });
});

function slot(page: Page, number: number): Locator {
	return page.getByRole('group', { name: `Lampiran ${number}`, exact: true });
}

function saveButton(page: Page): Locator {
	return page.getByRole('button', { name: 'Simpan tugas' });
}

async function writeAssignment(page: Page) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	await page.goto(`/sections/${section.id}/assignments/new`);
	await page.getByLabel('Judul').fill(ASSIGNMENT);
	await page.getByLabel('Deadline (WIB)').fill(DUE);
}

async function editAssignment(page: Page) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const fileId = await store(page, section.id, OLD_FILE);
	const address = `/api/sections/${section.id}/assignments`;
	const id = await create(page, address, {
		title: ASSIGNMENT,
		instructions: '',
		kind: 'individual',
		dueAt: `${DUE}:59.999+07:00`,
		attachmentFileIds: [fileId]
	});
	await page.goto(`/sections/${section.id}/assignments/${id}/edit`);
	await page.getByLabel('Judul').fill(NEW_ASSIGNMENT);
}

async function expectSaved(page: Page, title: string, attachments: string[]) {
	await expect(page.getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible();
	const downloads = page.getByRole('link', { name: /^Unduh / });
	await expect(downloads).toHaveCount(attachments.length);
	for (const name of attachments) {
		await expect(page.getByRole('link', { name: `Unduh ${name}` })).toBeVisible();
	}
}

test('a failed attachment holds the save until a retry stores it', async ({ page }) => {
	await writeAssignment(page);
	const posts = sent(page, 'POST');

	await chooseBroken(page, slot(page, 1), NEW_FILE);
	await expectHeld(slot(page, 1), saveButton(page));
	await expect(page.getByLabel('Judul')).toHaveValue(ASSIGNMENT);
	await expect(page.getByLabel('Deadline (WIB)')).toHaveValue(DUE);
	await expectAccessible(page);
	await retry(slot(page, 1));
	await saveButton(page).click();

	await expectSaved(page, ASSIGNMENT, [NEW_FILE]);
	expect(posts).toHaveLength(1);
});

test('removing a failed or refused attachment saves the rest', async ({ page }) => {
	await editAssignment(page);
	const patches = sent(page, 'PATCH');

	await chooseBroken(page, slot(page, 2), NEW_FILE);
	await expectHeld(slot(page, 2), saveButton(page));
	await remove(slot(page, 2));
	await expect(held(page)).toHaveCount(0);
	await chooseRefused(page, slot(page, 2));
	await expectHeld(slot(page, 2), saveButton(page), REFUSED_NOT_SAVED);
	await expectAccessible(page);
	await remove(slot(page, 2));
	await expect(held(page)).toHaveCount(0);
	await saveButton(page).click();

	await expectSaved(page, NEW_ASSIGNMENT, [OLD_FILE]);
	expect(patches).toHaveLength(1);
});

test('focus goes to the first upload with a problem, and each one stays', async ({ page }) => {
	await writeAssignment(page);
	const posts = sent(page, 'POST');
	const chooser = (number: number) => slot(page, number).getByRole('button', { name: CHOOSE });
	await chooseStored(page, slot(page, 1), 'satu.pdf');
	await chooseStored(page, slot(page, 2), 'dua.pdf');
	await chooseRefused(page, slot(page, 3));
	await chooseRefused(page, slot(page, 1));

	await saveButton(page).click();
	await expect(chooser(1)).toBeFocused();
	await expect(held(page)).toBeVisible();
	await remove(slot(page, 2));
	await expect(slot(page, 3).getByText(REFUSED_NOT_SAVED)).toBeVisible();
	await expect(held(page)).toBeVisible();
	await saveButton(page).click();
	await expect(chooser(1)).toBeFocused();
	await remove(slot(page, 1));
	await saveButton(page).click();
	await expect(chooser(3)).toBeFocused();
	await slot(page, 3).getByRole('button', { name: 'Hapus file' }).click();
	await expect(slot(page, 3)).toHaveCount(0);
	await expect(held(page)).toHaveCount(0);
	await saveButton(page).click();

	await expectSaved(page, ASSIGNMENT, []);
	expect(posts).toHaveLength(1);
});
