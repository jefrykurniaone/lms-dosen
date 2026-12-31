import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	signInAsNewLecturer,
	signInAsStudent,
	type SampleStudent
} from './classroom.ts';

const LINK = 'https://youtu.be/abc123';
const DUE = '2090-01-05T23:59:59.999+07:00';
const LARGEST_BYTES = 10_000_000;
const NARROWEST_WIDTH = 320;
const NARROW_HEIGHT = 640;
const DESTRUCTIVE = 'rgb(179, 38, 30)';
const UPLOADS = '**/api/sections/*/files?*';
const MINE = '**/submissions/mine';
const TIME = /\d{1,2} \S+ \d{4}\D+\d{2}\.\d{2} WIB/;
const HELD = /Jawaban belum terkirim karena ada unggahan yang bermasalah/;
const WAIT = /Tunggu sampai unggahan selesai/;

test.afterEach(clearCoursework);

const widthOf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

function originOf(): string {
	return new URL(String(test.info().project.use.baseURL)).origin;
}

function pdf(name: string, sizeBytes = 0) {
	const start = Buffer.from(`%PDF-1.7\n${name}`);
	const buffer = Buffer.concat([start, Buffer.alloc(Math.max(0, sizeBytes - start.length))]);
	return { name, mimeType: 'application/pdf', buffer };
}

async function call<T>(page: Page, method: string, path: string, data?: object): Promise<T> {
	const options = { method, data, headers: { origin: originOf() } };
	const response = await page.request.fetch(path, options);
	expect(response.ok(), `${method} ${path}`).toBe(true);
	return (await response.json()) as T;
}

async function openAssignment(page: Page, browser: Browser, kind: string, studentCount = 1) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const base = `/api/sections/${section.id}/assignments`;
	const data = { title: 'Esai Logika', instructions: '', kind, dueAt: DUE, attachmentFileIds: [] };
	const { assignment } = await call<{ assignment: { id: string } }>(page, 'POST', base, data);
	const students: { page: Page; student: SampleStudent }[] = [];
	for (let index = 0; index < studentCount; index += 1) {
		const student = await addSampleStudent(page, section.id);
		const context = await browser.newContext({ viewport: page.viewportSize() });
		const reader = await context.newPage();
		await signInAsStudent(reader, student);
		students.push({ page: reader, student });
	}
	const address = `/sections/${section.id}/assignments/${assignment.id}`;
	const api = `${base}/${assignment.id}`;
	const change = (body: object) => call(page, 'PATCH', api, body);
	return { address, api, change, students, first: students[0]!.page };
}

const slot = (page: Page, number: number) =>
	page.getByRole('group', { name: `File ${number}`, exact: true });
const linkField = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const send = (page: Page) => button(page, 'Kumpulkan');
const back = (page: Page) => page.getByRole('link', { name: 'Kembali ke daftar tugas' });
const leaving = (page: Page) => page.getByRole('dialog', { name: 'Jawaban belum terkirim' });

async function stay(page: Page) {
	const stayButton = leaving(page).getByRole('button', { name: 'Tetap di sini' });
	await expect(stayButton).toBeFocused();
	await stayButton.click();
	await expect(leaving(page)).toHaveCount(0);
}

async function choose(picker: Locator, file: ReturnType<typeof pdf>) {
	const chooser = picker.page().waitForEvent('filechooser');
	await picker.getByRole('button', { name: /^(Pilih|Ganti) file$/ }).click();
	await (await chooser).setFiles(file);
}

async function upload(page: Page, number: number, name: string, sizeBytes?: number) {
	await choose(slot(page, number), pdf(name, sizeBytes));
	await expect(slot(page, number).getByRole('button', { name: 'Ganti file' })).toBeVisible();
}

function writesOf(page: Page) {
	const writes: unknown[] = [];
	page.on('request', (request) => {
		if (request.method() === 'PUT') writes.push(request.postDataJSON());
	});
	return writes;
}

async function expectReceipt(page: Page, sender: string, punctuality: string, links: string[]) {
	await expect(heading(page, 'Sudah dikumpulkan')).toBeVisible();
	const facts = page.locator('section').filter({ has: heading(page, 'Sudah dikumpulkan') });
	await expect(facts.getByRole('definition')).toHaveText([TIME, punctuality, sender]);
	for (const name of links) await expect(facts.getByRole('link', { name })).toBeVisible();
}

test('a student hands in 10 MB and a link, then replaces the file', async ({ page, browser }) => {
	const opened = await openAssignment(page, browser, 'individual');
	const { address, change, students, first } = opened;
	const { name } = students[0]!.student;
	await first.goto(address);
	await expect(first.getByText(/Jawaban Anda belum terkirim\./)).toBeVisible();
	await expectAccessible(first);
	await upload(first, 1, 'esai.pdf', LARGEST_BYTES);
	await button(first, 'Tambah link YouTube').click();
	const link = linkField(first, 'Link YouTube 2');
	await expect(link).toBeFocused();
	await link.fill(LINK);
	await expectAccessible(first);
	await send(first).click();
	await expect(heading(first, 'Sudah dikumpulkan')).toBeFocused();
	await expectReceipt(first, name, 'Tepat waktu', ['Unduh esai.pdf', LINK]);
	const shown = first.getByRole('link', { name: LINK });
	await expect(shown).toHaveAttribute('target', '_blank');
	await expect(shown).toHaveAttribute('rel', /noopener noreferrer/);
	await expectAccessible(first);
	const oldFile = await first.getByRole('link', { name: 'Unduh esai.pdf' }).getAttribute('href');

	await button(first, 'Ganti jawaban').click();
	await expect(first.locator('legend', { hasText: 'Ganti jawaban' })).toBeFocused();
	await expect(first.getByText(/Perubahan ini belum terkirim\./)).toBeVisible();
	await expect(linkField(first, 'Link YouTube 2')).toHaveValue(LINK);
	await button(first, 'Hapus esai.pdf').click();
	await expect(button(first, 'Tambah file')).toBeFocused();
	await button(first, 'Tambah file').click();
	await upload(first, 2, 'perbaikan.pdf');
	await expectAccessible(first);
	await send(first).click();
	await expectReceipt(first, name, 'Tepat waktu', ['Unduh perbaikan.pdf', LINK]);
	await expect(first.getByRole('link', { name: 'Unduh esai.pdf' })).toHaveCount(0);
	expect((await first.request.get(oldFile!)).status()).toBe(404);

	await change({ dueAt: '2020-01-01T00:00:00.000Z' });
	await first.reload();
	await expectReceipt(first, name, 'Terlambat', [LINK]);
	const late = first.getByRole('definition').filter({ hasText: 'Terlambat' });
	await expect(late).toHaveCSS('color', DESTRUCTIVE);
	await first.setViewportSize({ width: NARROWEST_WIDTH, height: NARROW_HEIGHT });
	expect(await widthOf(first)).toBe(NARROWEST_WIDTH);
	await expect(first.getByText(/Jawaban masih diterima/)).toBeVisible();
	await expect(button(first, 'Ganti jawaban')).toBeVisible();
	await expectAccessible(first);
	await change({ dueAt: DUE });
	await first.reload();
	await expectReceipt(first, name, 'Tepat waktu', [LINK]);
	const onTime = first.getByRole('definition').filter({ hasText: 'Tepat waktu' });
	await expect(onTime).not.toHaveCSS('color', DESTRUCTIVE);
	await change({ isClosed: true });
	await first.reload();
	await expect(first.getByText(/Tugas ini sudah ditutup/)).toBeVisible();
	await expect(button(first, 'Ganti jawaban')).toHaveCount(0);
});

test('a failed or running upload and a wrong link hold the work', async ({ page, browser }) => {
	const { address, first } = await openAssignment(page, browser, 'individual');
	const writes = writesOf(first);
	await first.goto(address);
	await send(first).click();
	await expect(first.getByText(/Pilih paling sedikit satu file/)).toBeVisible();
	await first.route(UPLOADS, (route) => route.abort('connectionfailed'));
	await choose(slot(first, 1), pdf('esai.pdf'));
	await expect(slot(first, 1).getByRole('alert')).toBeVisible();
	await expect(first.getByText(HELD)).toHaveCount(0);
	await send(first).click();
	await expect(first.getByText(HELD)).toBeVisible();
	await expect(slot(first, 1).getByRole('button', { name: 'Pilih file' })).toBeFocused();
	await expectAccessible(first);
	await first.unroute(UPLOADS);

	const gate = Promise.withResolvers<void>();
	await first.route(UPLOADS, async (route) => {
		await gate.promise;
		await route.continue();
	});
	await slot(first, 1).getByRole('button', { name: 'Coba lagi' }).click();
	await expect(first.getByText(HELD)).toHaveCount(0);
	await expect(send(first)).toHaveAttribute('aria-disabled', 'true');
	await send(first).click({ force: true });
	await expect(first.getByText(WAIT)).toBeVisible();
	await back(first).click();
	await stay(first);
	gate.resolve();
	await expect(slot(first, 1).getByRole('button', { name: 'Ganti file' })).toBeVisible();
	await expect(first.getByText(WAIT)).toHaveCount(0);
	await expect(send(first)).toHaveAttribute('aria-disabled', 'false');

	await button(first, 'Tambah link YouTube').click();
	const link = linkField(first, 'Link YouTube 2');
	for (const wrong of ['', 'https://youtube.com.contoh.id/watch']) {
		await link.fill(wrong);
		await send(first).click();
		await expect(link).toBeFocused();
		await expect(link).toHaveAttribute('aria-invalid', 'true');
	}
	await expectAccessible(first);
	expect(writes).toEqual([]);
	await button(first, 'Hapus Link YouTube 2').click();
	await send(first).click();
	await expect(first.getByRole('link', { name: 'Unduh esai.pdf' })).toBeVisible();
	expect(writes).toHaveLength(1);
});

test('work that arrived without an answer counts as sent', async ({ page, browser }) => {
	const { address, students, first } = await openAssignment(page, browser, 'individual');
	await first.goto(address);
	await upload(first, 1, 'esai.pdf');
	let isLost = false;
	await first.route(MINE, async (route) => {
		if (route.request().method() !== 'PUT' || isLost) return route.continue();
		isLost = true;
		await route.fetch();
		await route.abort('connectionfailed');
	});
	await send(first).click();
	await expect(first.getByText(/Tidak ada sambungan ke server/)).toBeVisible();
	await send(first).click();
	await expectReceipt(first, students[0]!.student.name, 'Tepat waktu', ['Unduh esai.pdf']);
	await expect(first.getByText('Belum terkirim')).toHaveCount(0);
});

test('the submission fits the narrowest width', async ({ page, browser }) => {
	const { address, first } = await openAssignment(page, browser, 'individual');
	await first.setViewportSize({ width: NARROWEST_WIDTH, height: NARROW_HEIGHT });
	const expectFits = async () => {
		expect(await widthOf(first)).toBe(NARROWEST_WIDTH);
		await expectAccessible(first);
	};
	await first.goto(address);
	await upload(first, 1, `${'panjang'.repeat(15)}.pdf`);
	await button(first, 'Tambah link YouTube').click();
	await linkField(first, 'Link YouTube 2').fill(`${LINK}?${'a'.repeat(200)}`);
	await expectFits();
	await back(first).click();
	await expect(leaving(first)).toBeVisible();
	await expectFits();
	await stay(first);
	await send(first).click();
	await expect(heading(first, 'Sudah dikumpulkan')).toBeVisible();
	await expectFits();
	await button(first, 'Ganti jawaban').click();
	await expectFits();
});

test('unsent work is asked about before the student leaves', async ({ page, browser }) => {
	const { address, first } = await openAssignment(page, browser, 'individual');
	const list = address.slice(0, address.lastIndexOf('/'));
	await first.goto(list);
	await first.getByRole('link', { name: 'Esai Logika' }).click();
	await expect(send(first)).toBeVisible();
	await back(first).click();
	await expect(first).toHaveURL(list);
	await first.goBack();
	await upload(first, 1, 'esai.pdf');
	await button(first, 'Tambah link YouTube').click();
	await linkField(first, 'Link YouTube 2').fill(LINK);
	await back(first).click();
	await expect(leaving(first)).toContainText('file dan link yang belum dikumpulkan akan hilang');
	await expectAccessible(first);
	await stay(first);
	await first.evaluate(() => history.forward());
	await stay(first);
	await expect(first).toHaveURL(address);
	await expect(slot(first, 1)).toContainText('esai.pdf');
	await expect(linkField(first, 'Link YouTube 2')).toHaveValue(LINK);
	const warned = first.waitForEvent('dialog');
	await first.close({ runBeforeUnload: true });
	const warning = await warned;
	expect(warning.type()).toBe('beforeunload');
	await warning.dismiss();
	const deleted = first.waitForResponse((answer) => answer.request().method() === 'DELETE');
	await first.evaluate(() => history.back());
	await leaving(first).getByRole('button', { name: 'Pergi' }).click();
	expect((await deleted).status()).toBe(204);
	await expect(first).toHaveURL(list);
	await expect(leaving(first)).toHaveCount(0);

	await first.getByRole('link', { name: 'Esai Logika' }).click();
	await upload(first, 1, 'esai.pdf');
	await send(first).click();
	await expect(heading(first, 'Sudah dikumpulkan')).toBeVisible();
	await button(first, 'Ganti jawaban').click();
	await back(first).click();
	await expect(first).toHaveURL(list);
	await first.goBack();
	await button(first, 'Ganti jawaban').click();
	await button(first, 'Hapus esai.pdf').click();
	await back(first).click();
	await leaving(first).getByRole('button', { name: 'Pergi' }).click();
	await expect(first).toHaveURL(list);
});
