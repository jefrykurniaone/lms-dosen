import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	signInAsNewLecturer,
	signInAsStudent
} from './classroom.ts';
import { expectDownloadName } from './download.ts';

const FILE_ADDRESS = /\/api\/sections\/[^/]+\/files\/[^/?]+$/;
const WORKER_ADDRESS = '**/pdf.worker*';
const PDF_ONLY_ASSET = /pdf\.worker|Liberation|Foxit|\.wasm/;
const PDFJS_VERSION = '6.5.438';
const DARK_CHANNEL = 128;
const LEAST_INK = 200;
const SETTLE_MS = 500;
const TITLE_X = 64;
const PAGE_WIDTH = 595;
const POSITION_DIGITS = 2;
const MOST_ZOOM = 300;
const JUNK_BYTES = 2000;
const THREE_PAGES = 'Tiga halaman.pdf';

const fixture = (name: string) => readFileSync(`e2e/fixtures/${name}`);
const threePages = () => fixture('three-pages.pdf');
const originOf = () => new URL(String(test.info().project.use.baseURL)).origin;

async function prepare(page: Page, name = THREE_PAGES, bytes = threePages()) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const headers = { origin: originOf() };
	const address = `/api/sections/${section.id}/files?${new URLSearchParams({ name })}`;
	const uploaded = await page.request.post(address, {
		data: bytes,
		headers: { ...headers, 'content-type': 'application/octet-stream' }
	});
	const { file } = (await uploaded.json()) as { file: { id: string } };
	const data = { title: name, fileId: file.id };
	const saved = await page.request.post(`/api/sections/${section.id}/materials`, {
		data,
		headers
	});
	expect(saved.ok()).toBe(true);
	return { section, viewer: `/sections/${section.id}/files/${file.id}` };
}

function record(page: Page) {
	const requests: Request[] = [];
	const errors: string[] = [];
	page.on('request', (request) => requests.push(request));
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(message.text());
	});
	page.on('dialog', (dialog) => {
		errors.push(dialog.message());
		void dialog.dismiss();
	});
	const addresses = () => requests.map((request) => request.url());
	return { errors, addresses };
}

const sheets = (page: Page) => page.getByRole('region', { name: 'Isi PDF' }).getByRole('listitem');

function inkOf(canvas: Locator) {
	return canvas.evaluate((element: HTMLCanvasElement, dark) => {
		const context = element.getContext('2d')!;
		const { data } = context.getImageData(0, 0, element.width, element.height);
		return data.filter((value, index) => index % 4 === 0 && value < dark).length;
	}, DARK_CHANNEL);
}

async function expectDrawn(sheet: Locator) {
	await sheet.scrollIntoViewIfNeeded();
	await expect(sheet.locator('canvas')).toHaveCount(1);
	expect(await inkOf(sheet.locator('canvas'))).toBeGreaterThan(LEAST_INK);
}

async function expectTextOverPage(sheet: Locator, text: string) {
	const word = sheet.getByText(text);
	await expect(word).toBeAttached();
	const page = (await sheet.locator('figure > div').boundingBox())!;
	const span = (await word.boundingBox())!;
	expect((span.x - page.x) / page.width).toBeCloseTo(TITLE_X / PAGE_WIDTH, POSITION_DIGITS);
	expect(span.x + span.width).toBeLessThan(page.x + page.width);
}

async function pressUntilDisabled(page: Page, button: Locator) {
	await button.focus();
	while ((await button.getAttribute('aria-disabled')) !== 'true') {
		await page.keyboard.press('Enter');
	}
}

async function expectDownload(page: Page, name: string, bytes: Buffer) {
	const download = page.waitForEvent('download');
	await page.getByRole('link', { name: `Unduh ${name}` }).click();
	const received = await download;
	expectDownloadName(received, name);
	expect(readFileSync(await received.path()).equals(bytes)).toBe(true);
}

async function hold(page: Page, address: RegExp | string) {
	const gate = Promise.withResolvers<void>();
	await page.route(address, async (route) => {
		await gate.promise;
		await route.continue();
	});
	return gate;
}

async function backToMaterials(page: Page) {
	await page.getByRole('link', { name: 'Materi', exact: true }).click();
	await expect(page.getByRole('heading', { level: 2, name: 'Materi' })).toBeVisible();
}

test.afterEach(clearCoursework);

test('a student reads every page with one request for the file', async ({ page }) => {
	const { section, viewer } = await prepare(page);
	await signInAsStudent(page, await addSampleStudent(page, section.id));
	await page.goto(`/sections/${section.id}`);
	const seen = record(page);

	await page.getByRole('link', { name: THREE_PAGES, exact: true }).click();
	await expect(page).toHaveURL(viewer);
	await expect(sheets(page)).toHaveCount(3);
	await expect(page).toHaveTitle(`${THREE_PAGES}, ${section.label} | LMS`);
	for (const sheet of await sheets(page).all()) await expectDrawn(sheet);
	await expect(sheets(page).nth(0)).toContainText('Halaman 1 dari 3');
	await expectTextOverPage(sheets(page).nth(0), 'Halaman pertama');
	await expectTextOverPage(sheets(page).nth(1), 'Halaman kedua');
	await expect(sheets(page).nth(2).getByText('Halaman ketiga')).toBeAttached();
	await expectAccessible(page);

	expect(seen.addresses().filter((address) => FILE_ADDRESS.test(address))).toHaveLength(1);
	expect(seen.addresses().filter((address) => /sandbox|quickjs/.test(address))).toEqual([]);
	const own = new RegExp(`^(blob:|data:|${originOf()}/)`);
	expect(seen.addresses().filter((address) => !own.test(address))).toEqual([]);
	expect(page.workers()).toHaveLength(1);
	await expectDownload(page, THREE_PAGES, threePages());

	await backToMaterials(page);
	await expect.poll(() => page.workers().length).toBe(0);
	expect(seen.errors).toEqual([]);
});

test('zoom works by keyboard and only the PDF scrolls sideways', async ({ page }) => {
	const { viewer } = await prepare(page);
	await page.goto(viewer);
	const area = page.getByRole('region', { name: 'Isi PDF' });
	const zoomIn = page.getByRole('button', { name: 'Perbesar' });
	const zoomOut = page.getByRole('button', { name: 'Perkecil' });
	const level = page.getByRole('status').filter({ hasText: '%' });
	const sideways = () =>
		page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	const first = sheets(page).nth(0);
	await expectDrawn(first);
	await expect(level).toHaveText('Perbesaran 100%');
	const fitted = (await first.locator('canvas').boundingBox())!.width;

	await pressUntilDisabled(page, zoomIn);
	await expect(level).toHaveText(`Perbesaran ${MOST_ZOOM}%`);
	await expect(zoomIn).toBeFocused();
	await expect
		.poll(async () => (await first.locator('canvas').boundingBox())!.width)
		.toBeGreaterThan(fitted * 2);
	await expectTextOverPage(first, 'Halaman pertama');
	expect(await sideways()).toBeLessThanOrEqual(0);

	await page.keyboard.press('Tab');
	await expect(page.getByRole('link', { name: `Unduh ${THREE_PAGES}` })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(area).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await expect.poll(() => area.evaluate((box) => box.scrollLeft)).toBeGreaterThan(0);

	await expectDrawn(sheets(page).nth(2));
	await expect(first.locator('canvas')).toHaveCount(0);
	await expectDrawn(first);
	await expect(sheets(page).nth(2).locator('canvas')).toHaveCount(0);

	await pressUntilDisabled(page, zoomOut);
	await expect(level).toHaveText('Perbesaran 50%');
});

test('standard fonts come from the app and draw readable text', async ({ page }) => {
	const { viewer } = await prepare(page, 'Huruf standar.pdf', fixture('standard-font.pdf'));
	const seen = record(page);
	await page.goto(viewer);

	await expectDrawn(sheets(page).nth(0));
	await expect(sheets(page).nth(0).getByText('Huruf Courier tanpa disertakan')).toBeAttached();
	const fonts = seen.addresses().filter((address) => /Liberation|Foxit/.test(address));
	expect(fonts.length).toBeGreaterThanOrEqual(3);
	for (const font of fonts) {
		expect(font.startsWith(`${originOf()}/_app/immutable/`)).toBe(true);
		expect((await page.request.get(font)).ok()).toBe(true);
	}
	expect(seen.errors).toEqual([]);
});

test('no other page loads pdf.js', async ({ page }) => {
	const { section, viewer } = await prepare(page);
	const scripts: Promise<string>[] = [];
	page.on('response', (response) => {
		if (response.request().resourceType() === 'script') scripts.push(response.text());
	});
	const seen = record(page);
	const hasLibrary = async () =>
		(await Promise.all(scripts)).some((text) => text.includes(PDFJS_VERSION));

	for (const address of ['/', `/sections/${section.id}/students`, `/sections/${section.id}`]) {
		await page.goto(address);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	}
	await page.getByRole('link', { name: THREE_PAGES, exact: true }).hover();
	await page.waitForTimeout(SETTLE_MS);
	expect(await hasLibrary()).toBe(false);
	expect(seen.addresses().filter((address) => PDF_ONLY_ASSET.test(address))).toEqual([]);

	await page.goto(viewer);
	await expectDrawn(sheets(page).nth(0));
	expect(await hasLibrary()).toBe(true);
});

test('leaving during the load aborts it and leaves nothing behind', async ({ page }) => {
	const { viewer } = await prepare(page);
	const seen = record(page);
	const file = await hold(page, FILE_ADDRESS);
	await page.goto(viewer);
	await expect(page.getByRole('status').filter({ hasText: 'Memuat PDF' })).toBeVisible();
	const aborted = page.waitForEvent('requestfailed', (request) => FILE_ADDRESS.test(request.url()));
	await backToMaterials(page);
	await aborted;
	file.resolve();
	expect(page.workers()).toHaveLength(0);

	const library = await hold(page, WORKER_ADDRESS);
	const asked = page.waitForRequest(WORKER_ADDRESS);
	await page.goto(viewer);
	await asked;
	await backToMaterials(page);
	library.resolve();

	await page.waitForTimeout(SETTLE_MS);
	await expect.poll(() => page.workers().length).toBe(0);
	expect(seen.errors).toEqual([]);
});

const UNSHOWABLE = [
	{ name: 'Terkunci.pdf', bytes: () => fixture('password.pdf'), says: /dikunci dengan kata sandi/ },
	{ name: 'Rusak.pdf', bytes: () => junkAfter('%PDF-1.7\n'), says: /PDF ini rusak/ },
	{ name: 'Catatan.docx', bytes: () => junkAfter('PK\u0003\u0004'), says: /File ini bukan PDF/ },
	{ name: 'Lama.pdf', bytes: threePages, says: /browsernya terlalu lama/ }
];
const OLD_BROWSER_ONLY = 'Lama.pdf';

function junkAfter(signature: string) {
	return Buffer.concat([Buffer.from(signature), randomBytes(JUNK_BYTES)]);
}

async function breakWorker(page: Page) {
	const body = 'throw new SyntaxError("too old");';
	await page.route(WORKER_ADDRESS, (route) =>
		route.fulfill({ contentType: 'text/javascript', body })
	);
}

for (const { name, bytes, says } of UNSHOWABLE) {
	test(`${name} is explained and can be downloaded`, async ({ page }) => {
		const content = bytes();
		const { viewer } = await prepare(page, name, content);
		if (name === OLD_BROWSER_ONLY) await breakWorker(page);
		await page.goto(viewer);
		await expect(page.getByRole('alert')).toContainText(says);
		await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
		await expectAccessible(page);
		await expectDownload(page, name, content);
	});
}

test('a lost connection can be retried and a missing file says so', async ({ page }) => {
	const { section, viewer } = await prepare(page);
	await page.route(FILE_ADDRESS, (route) => route.abort('connectionfailed'));
	await page.goto(viewer);
	await expect(page.getByRole('alert')).toContainText('File gagal dimuat');
	await page.unroute(FILE_ADDRESS);
	await page.getByRole('button', { name: 'Coba lagi' }).click();
	await expect(sheets(page)).toHaveCount(3);

	await page.goto(`/sections/${section.id}/files/${crypto.randomUUID()}`);
	await expect(page.getByRole('heading', { name: 'File tidak ditemukan' })).toBeVisible();
	await expect(page.getByRole('link', { name: /Unduh/ })).toHaveCount(0);
	await expectAccessible(page);
});
