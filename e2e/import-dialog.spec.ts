import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { compile } from '@inlang/paraglide-js';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import writeExcelFile from 'write-excel-file/node';
import { cfArguments, issueLecturerLink, type LinkTarget } from '../scripts/lecturer-link.ts';
import { derivePasswordKey } from '../src/lib/password-key.ts';
import type * as Messages from '../src/lib/paraglide/messages.js';
import { expectAccessible } from './axe.ts';

const TARGET: LinkTarget = { kind: 'local', persistTo: '.cloudflare/state-e2e' };
const LECTURER_PASSWORD = 'Kopi-Tubruk-2026';
const FIXTURE = 'e2e/fixtures/students.xlsx';
const WORKBOOK_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const NAME = 'Mahasiswa Contoh 1';
const NARROW = { width: 320, height: 640 };
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1920, height: 1080 };
const CLOSE_INSET = 16;
const TITLE_INSET = 24;
const BAND_HEIGHT = 48;

function runSql(...sql: string[]) {
	const statements = sql.map((statement) => ({ sql: statement, params: [] }));
	execFileSync('node_modules/.bin/cf', cfArguments(TARGET, statements), { stdio: 'pipe' });
}

async function post(request: APIRequestContext, origin: string, path: string, data: object) {
	const response = await request.post(`/api/${path}`, { data, headers: { origin } });
	expect(response.ok(), `POST ${path}`).toBe(true);
	const [record] = Object.values((await response.json()) as Record<string, { id?: string }>);
	return String(record?.id);
}

async function openStudents(page: Page, baseURL: string | undefined) {
	const tables = ['enrollments', 'sections', 'terms', 'courses', 'programs'];
	const students = `delete from users where role = 'student'`;
	runSql(...tables.map((table) => `delete from ${table}`), students);
	const origin = String(baseURL);
	const username = `dosen.${randomUUID().slice(0, 8)}`;
	const account = { target: TARGET, username, name: 'Dosen Contoh', origin };
	const token = new URLSearchParams(new URL(await issueLecturerLink(account)).hash.slice(1));
	const passwordKey = await derivePasswordKey(LECTURER_PASSWORD, username);
	const redemption = { token: token.get('token'), username, passwordKey };
	await post(page.request, origin, 'setup-link-redemptions', redemption);
	await post(page.request, origin, 'auth/sign-in/username', { username, passwordKey });
	const programId = await post(page.request, origin, 'programs', { name: 'Arkeologi' });
	const course = { name: 'Logika', programId: null };
	const courseId = await post(page.request, origin, 'courses', course);
	const termId = await post(page.request, origin, 'terms', { startYear: 2026, parity: 'odd' });
	const section = { programId, courseId, termId, name: '1A' };
	await page.goto(`/sections/${await post(page.request, origin, 'sections', section)}/students`);
	await expect(page.getByRole('heading', { name: 'Mahasiswa', exact: true })).toBeVisible();
}

const uploadOf = (buffer: Buffer) => ({ name: 'kelas.xlsx', mimeType: WORKBOOK_TYPE, buffer });
const classFile = (...students: string[][]) =>
	writeExcelFile([['NIM', 'Nama'], ...students]).toBuffer();

async function settle(dialog: Locator) {
	await dialog.evaluate((box) => Promise.all(box.getAnimations().map(({ finished }) => finished)));
}

async function openImport(page: Page, file: string | Buffer = FIXTURE): Promise<Locator> {
	await page.getByRole('button', { name: 'Impor dari Excel' }).click();
	const dialog = page.getByRole('dialog');
	const input = dialog.getByLabel('File Excel');
	await expect(input).toBeFocused();
	await input.setInputFiles(typeof file === 'string' ? file : uploadOf(file));
	await expect(dialog.getByRole('heading', { name: 'Pratinjau' })).toBeFocused();
	await settle(dialog);
	return dialog;
}

const closeOf = (dialog: Locator) => dialog.getByRole('button', { name: 'Tutup', exact: true });
const scrollTopOf = (dialog: Locator) => dialog.evaluate((box) => box.scrollTop);
const overflowOf = (dialog: Locator) => dialog.evaluate((box) => box.scrollWidth - box.clientWidth);

const boxOf = (target: Locator) =>
	target.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect);

async function scrollToShare(dialog: Locator, share: number) {
	await dialog.evaluate((box, part) => {
		box.scrollTop = (box.scrollHeight - box.clientHeight) * part;
	}, share);
}

async function expectCloseInCorner(dialog: Locator) {
	const [frame, close] = [await boxOf(dialog), await boxOf(closeOf(dialog))];
	expect(close.y - frame.y).toBeCloseTo(CLOSE_INSET, 0);
	expect(frame.x + frame.width - (close.x + close.width)).toBeCloseTo(CLOSE_INSET, 0);
	const isOnTop = await closeOf(dialog).evaluate((button) => {
		const { left, right, top, bottom } = button.getBoundingClientRect();
		return [left + 6, (left + right) / 2, right - 6].every((x) =>
			[top + 6, (top + bottom) / 2, bottom - 6].every((y) =>
				button.contains(document.elementFromPoint(x, y))
			)
		);
	});
	expect(isOnTop).toBe(true);
}

function showsInTopBand(dialog: Locator): Promise<string[]> {
	return dialog.evaluate((box, height) => {
		const title = document.getElementById(box.getAttribute('aria-labelledby') ?? '');
		const close = [...box.querySelectorAll('button')].at(-1);
		const frame = box.getBoundingClientRect();
		const found = new Set<string>();
		for (let y = frame.top + 2; y < frame.top + height; y += 4) {
			for (let x = frame.left + 16; x < frame.right - 16; x += 8) {
				const hit = document.elementFromPoint(x, y);
				if (hit === box || title?.contains(hit) || close?.contains(hit)) continue;
				found.add(hit?.textContent?.trim().slice(0, 40) ?? 'nothing');
			}
		}
		return [...found];
	}, BAND_HEIGHT);
}

function lineCount(cell: Locator): Promise<number> {
	return cell.evaluate((element) => {
		const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
		const tops = new Set<number>();
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			if (!node.textContent?.trim()) continue;
			const range = document.createRange();
			range.selectNodeContents(node);
			for (const { top } of range.getClientRects()) tops.add(Math.round(top));
		}
		return tops.size;
	});
}

test('the close button stays put and covers nothing', async ({ page, baseURL }) => {
	await openStudents(page, baseURL);
	await page.setViewportSize(NARROW);
	for (const share of [0, 0.5, 1]) {
		const dialog = await openImport(page);
		expect(await dialog.evaluate((box) => box.scrollHeight - box.clientHeight)).toBeGreaterThan(
			200
		);
		await scrollToShare(dialog, share);
		await expectCloseInCorner(dialog);
		expect(await showsInTopBand(dialog), `scroll share ${share}`).toEqual([]);
		expect(await overflowOf(dialog)).toBe(0);
		const close = await boxOf(closeOf(dialog));
		await page.mouse.click(close.x + close.width / 2, close.y + close.height / 2);
		await expect(dialog).toHaveCount(0);
	}
});

test('a long dialog keeps focus in view by keyboard', async ({ page, baseURL }) => {
	await openStudents(page, baseURL);
	await page.setViewportSize(NARROW);
	const imported = await openImport(page);
	await page.keyboard.press('End');
	await expect.poll(() => scrollTopOf(imported)).toBeGreaterThan(200);
	await closeOf(imported).focus();
	await page.keyboard.press('Home');
	await expect.poll(() => scrollTopOf(imported)).toBe(0);
	await page.keyboard.press('Escape');
	await expect(imported).toHaveCount(0);

	await page.setViewportSize({ ...NARROW, height: 360 });
	await page.goto('/');
	await page.getByRole('button', { name: 'Buat Kelas' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByLabel('Semester')).toBeFocused();
	await closeOf(dialog).focus();
	await scrollToShare(dialog, 1);
	const controls = [
		dialog.getByRole('button', { name: 'Buat Kelas' }),
		dialog.getByLabel('Nama Kelas'),
		dialog.getByLabel('Prodi'),
		dialog.getByLabel('Mata kuliah'),
		dialog.getByLabel('Semester')
	];
	for (const control of controls) {
		await page.keyboard.press('Shift+Tab');
		await expect(control).toBeFocused();
		const [frame, focused] = [await boxOf(dialog), await boxOf(control)];
		expect(focused.y - frame.y).toBeGreaterThanOrEqual(BAND_HEIGHT);
		expect(focused.y + focused.height).toBeLessThanOrEqual(frame.y + frame.height);
	}
});

test('dialogs that do not scroll look and tab as before', async ({ page, baseURL }) => {
	await openStudents(page, baseURL);
	for (const size of [NARROW, WIDE]) {
		await page.setViewportSize({ ...size, height: WIDE.height });
		await page.getByRole('button', { name: 'Tambah mahasiswa' }).click();
		const dialog = page.getByRole('dialog', { name: 'Tambah mahasiswa' });
		await expect(dialog.getByLabel('NIM')).toBeFocused();
		await expect(dialog).toHaveAccessibleDescription(/password acak/);
		await settle(dialog);
		const [frame, title] = [await boxOf(dialog), await boxOf(dialog.getByRole('heading'))];
		expect(title.y - frame.y).toBeCloseTo(TITLE_INSET, 0);
		expect(title.x - frame.x).toBeCloseTo(TITLE_INSET, 0);
		expect(await dialog.evaluate((box) => box.scrollHeight - box.clientHeight)).toBe(0);
		await expectCloseInCorner(dialog);
		const submit = dialog.getByRole('button', { name: 'Tambah mahasiswa' });
		const order = [dialog.getByLabel('Nama'), submit, closeOf(dialog), dialog.getByLabel('NIM')];
		for (const next of order) {
			await page.keyboard.press('Tab');
			await expect(next).toBeFocused();
		}
		await page.keyboard.press('Escape');
		await expect(dialog).toHaveCount(0);
	}
});

test('the preview keeps a name on one line and every reason whole', async ({ page, baseURL }) => {
	await openStudents(page, baseURL);
	await page.setViewportSize(WIDE);
	const dialog = await openImport(page);
	const table = dialog.getByRole('table', { name: 'Pratinjau' });
	await expect(table.getByRole('columnheader')).toHaveText(['Baris', 'NIM', 'Nama', 'Status']);
	expect(await lineCount(table.getByRole('cell', { name: NAME, exact: true }))).toBe(1);
	const reason = 'Bermasalah: NIM tidak bisa dibaca. Simpan selnya sebagai teks, tanpa spasi.';
	await expect(table.getByRole('cell', { name: reason })).toBeVisible();
	const clipped = await table
		.getByRole('cell')
		.evaluateAll((cells) => cells.filter((cell) => cell.scrollWidth > cell.clientWidth).length);
	expect(clipped).toBe(0);
	expect(await overflowOf(dialog)).toBe(0);
});

test('counted messages use the singular for one in English', async () => {
	const outdir = test.info().outputPath('messages');
	await compile({ project: './project.inlang', outdir });
	const { m } = (await import(pathToFileURL(`${outdir}/messages.js`).href)) as typeof Messages;
	const render = (count: number, locale: 'en' | 'id') =>
		[
			m.students_count,
			m.import_start,
			m.import_done_created,
			m.import_done_enrolled,
			m.import_done_already
		].map((message) => message({ count }, { locale }));
	const forms = [
		[0, 's', 'were'],
		[1, '', 'was'],
		[2, 's', 'were']
	] as const;
	for (const [count, s, were] of forms) {
		expect(render(count, 'en')).toEqual([
			`${count} student${s}`,
			`Import ${count} student${s}`,
			`${count} new account${s} created`,
			`${count} student${s} with an account enrolled`,
			`${count} student${s} ${were} already enrolled`
		]);
		expect(render(count, 'id')).toEqual([
			`${count} mahasiswa`,
			`Impor ${count} mahasiswa`,
			`${count} akun baru dibuat`,
			`${count} mahasiswa yang sudah punya akun didaftarkan`,
			`${count} mahasiswa sudah terdaftar sebelumnya`
		]);
	}
});

for (const size of [NARROW, PHONE, WIDE]) {
	test(`the preview is accessible at ${size.width} px in both modes`, async ({ page, baseURL }) => {
		await page.setViewportSize(size);
		await openStudents(page, baseURL);
		const longName = 'Mahasiswa Contoh Dengan Nama Karangan '.repeat(3).trim();
		const students = await classFile(['00012345', longName], ['12 350', NAME]);
		for (const file of [FIXTURE, students]) {
			const dialog = await openImport(page, file);
			await expect(dialog.getByRole('table', { name: 'Pratinjau' })).toBeVisible();
			await expect(dialog.getByRole('columnheader')).toHaveCount(4);
			await expectAccessible(page);
			await scrollToShare(dialog, 1);
			await expectAccessible(page);
			expect(await overflowOf(dialog)).toBe(0);
			await page.keyboard.press('Escape');
			await expect(dialog).toHaveCount(0);
		}
	});
}
