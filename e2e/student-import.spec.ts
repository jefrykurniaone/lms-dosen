import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readSheet } from 'read-excel-file/node';
import writeExcelFile from 'write-excel-file/node';
import { cfArguments, issueLecturerLink, type LinkTarget } from '../scripts/lecturer-link.ts';
import { expectAccessible } from './axe.ts';

const TARGET: LinkTarget = { kind: 'local', persistTo: '.cloudflare/state-e2e' };
const LECTURER_PASSWORD = 'Kopi-Tubruk-2026';
const FIXTURE = 'e2e/fixtures/students.xlsx';
const WORKBOOK_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ENROLLMENTS_API = '**/enrollments';
const CLASS_SIZE = 40;
const NARROWEST_WIDTH = 320;
const IMPORT_TIMEOUT_MS = 120_000;
const GENERATED_PASSWORD = /^[A-Za-z0-9]{12}$/;

function runSql(...sql: string[]) {
	const statements = sql.map((statement) => ({ sql: statement, params: [] }));
	execFileSync('node_modules/.bin/cf', cfArguments(TARGET, statements), { stdio: 'pipe' });
}

async function signIn(page: Page, username: string, password: string) {
	await page.context().clearCookies();
	await page.goto('/login');
	await page.getByLabel('Username').fill(username);
	await page.getByLabel('Password').fill(password);
	await page.keyboard.press('Enter');
}

async function post(page: Page, path: string, data: object): Promise<string> {
	const headers = { origin: new URL(page.url()).origin };
	const response = await page.request.post(`/api/${path}`, { data, headers });
	const [record] = Object.values((await response.json()) as Record<string, { id: string }>);
	return String(record?.id);
}

async function openStudents(page: Page, baseURL: string | undefined): Promise<string> {
	const username = `dosen.${randomUUID().slice(0, 8)}`;
	const account = { target: TARGET, username, name: 'Dosen Contoh', origin: String(baseURL) };
	await page.goto(await issueLecturerLink(account));
	await page.getByLabel('Password baru', { exact: true }).fill(LECTURER_PASSWORD);
	await page.getByLabel('Ulangi password baru').fill(LECTURER_PASSWORD);
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/login$/);
	await signIn(page, username, LECTURER_PASSWORD);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kelas saya');
	const programId = await post(page, 'programs', { name: 'Arkeologi' });
	const courseId = await post(page, 'courses', { name: 'Logika', programId: null });
	const termId = await post(page, 'terms', { startYear: 2026, parity: 'odd' });
	const sectionId = await post(page, 'sections', { programId, courseId, termId, name: '1A' });
	await page.goto(`/sections/${sectionId}`);
	await page.getByRole('link', { name: 'Mahasiswa', exact: true }).click();
	await expect(page.getByText('Belum ada mahasiswa di Kelas ini.')).toBeVisible();
	return sectionId;
}

async function chooseFile(page: Page, file: string | { name: string; buffer: Buffer }) {
	await page.getByRole('button', { name: 'Impor dari Excel' }).click();
	const input = page.getByLabel('File Excel');
	if (typeof file === 'string') await input.setInputFiles(file);
	else await input.setInputFiles({ ...file, mimeType: WORKBOOK_TYPE });
}

async function classFile(length: number): Promise<{ name: string; buffer: Buffer }> {
	const students = Array.from({ length }, (_, index) => {
		return [`000${20001 + index}`, `Mahasiswa Contoh ${index + 1}`];
	});
	const buffer = await writeExcelFile([['NIM', 'Nama'], ...students]).toBuffer();
	return { name: 'kelas.xlsx', buffer };
}

async function loseNextAnswer(page: Page) {
	await page.route(
		ENROLLMENTS_API,
		async (route) => {
			await route.fetch();
			await route.abort('connectionreset');
		},
		{ times: 1 }
	);
}

async function downloadedList(page: Page) {
	const started = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Unduh daftar password' }).click();
	const download = await started;
	expect(download.suggestedFilename()).toBe('password-mahasiswa-Logika-Arkeologi-1A.xlsx');
	return readSheet(await download.path());
}

async function addStudent(dialog: Locator, studentNumber: string, name: string) {
	await dialog.getByLabel('NIM').fill(studentNumber);
	await dialog.getByLabel('Nama').fill(name);
	await dialog.getByLabel('Nama').press('Enter');
}

test.beforeEach(() => {
	const tables = ['enrollments', 'sections', 'terms', 'courses', 'programs'];
	runSql(
		...tables.map((table) => `delete from ${table}`),
		`delete from users where role = 'student'`
	);
});

test('a file with broken rows is imported, then one student is added', async ({
	page,
	baseURL
}) => {
	await openStudents(page, baseURL);
	await expectAccessible(page);
	const dialog = page.getByRole('dialog');
	await page.getByRole('button', { name: 'Tambah mahasiswa' }).click();
	await dialog.getByLabel('Nama').press('Enter');
	await expect(dialog.getByText('Isi NIM.')).toBeVisible();
	await expect(dialog.getByLabel('NIM')).toBeFocused();
	await expectAccessible(page);
	await addStudent(dialog, '00010001', 'Nama Di Akun');
	await expect(dialog.getByText('Nama Di Akun terdaftar di Kelas ini.')).toBeFocused();
	const password = await dialog.getByRole('definition').last().innerText();
	expect(password).toMatch(GENERATED_PASSWORD);
	await expectAccessible(page);
	await page.keyboard.press('Escape');
	await expect(dialog.getByText('Password mahasiswa ini belum disalin.')).toBeVisible();
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Kembali' }).click();
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
	await dialog.getByRole('button', { name: 'Salin password' }).click();
	await expect(dialog.getByText('Password disalin.')).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(password);
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);

	runSql(`update enrollments set status = 'removed'`);
	await chooseFile(page, FIXTURE);
	await expect(dialog.getByRole('heading', { name: 'Pratinjau' })).toBeFocused();
	await expect(dialog.getByRole('listitem')).toHaveText([
		'3 baru',
		'1 sudah punya akun',
		'5 bermasalah dan dilewati'
	]);
	await expect(dialog.getByRole('row')).toHaveText([
		/Baris\s*NIM\s*Nama\s*Status/,
		/3\s*00012345\s*Mahasiswa Contoh 1\s*Baru/,
		/4\s*00012346\s*=SUM\(A1:A9\)\s*Baru/,
		/5\s*12347\s*Mahasiswa Contoh 3\s*Baru/,
		/6\s*Mahasiswa Contoh 4\s*Bermasalah: NIM kosong/,
		/7\s*00012348\s*Bermasalah: nama kosong/,
		/8\s*00012349\s*Mahasiswa Contoh 6\s*Bermasalah: NIM ganda di file/,
		/9\s*00012349\s*Mahasiswa Contoh 7\s*Bermasalah: NIM ganda di file/,
		/10\s*00010001\s*Nama Di File\s*Sudah punya akun\s*Nama di akun: Nama Di Akun\./,
		/11\s*12 350\s*Mahasiswa Contoh 9\s*Bermasalah: NIM tidak bisa dibaca/
	]);
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Impor 4 mahasiswa' }).click();
	await expect(dialog.getByRole('heading', { name: 'Impor selesai' })).toBeFocused();
	await expect(dialog.getByRole('listitem')).toHaveText([
		'3 akun baru dibuat',
		'1 mahasiswa yang sudah punya akun didaftarkan',
		'0 mahasiswa sudah terdaftar sebelumnya',
		'5 bermasalah dan dilewati'
	]);
	await expectAccessible(page);
	const list = await downloadedList(page);
	expect(list.map(([studentNumber, name]) => [studentNumber, name])).toEqual([
		['NIM', 'Nama'],
		['00012345', 'Mahasiswa Contoh 1'],
		['00012346', '=SUM(A1:A9)'],
		['12347', 'Mahasiswa Contoh 3']
	]);
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('cell', { name: 'Nama Di Akun' })).toBeVisible();
	await expect(page.getByText('4 mahasiswa')).toBeVisible();
	await expectAccessible(page);
	await signIn(page, '00010001', password);
	await expect(page.getByRole('banner')).toContainText('Nama Di Akun');
});

test('40 students survive a lost answer, and one signs in', async ({ page, baseURL }) => {
	test.setTimeout(IMPORT_TIMEOUT_MS);
	await openStudents(page, baseURL);
	const dialog = page.getByRole('dialog');
	await chooseFile(page, await classFile(CLASS_SIZE));
	await loseNextAnswer(page);
	await dialog.getByRole('button', { name: `Impor ${CLASS_SIZE} mahasiswa` }).click();
	await expect(dialog.getByRole('progressbar')).toBeVisible();
	await expect(dialog.getByRole('heading', { name: 'Impor terhenti' })).toBeFocused({
		timeout: IMPORT_TIMEOUT_MS
	});
	await expect(dialog.getByRole('alert')).toContainText('Tidak ada sambungan ke server.');
	await expectAccessible(page);
	await page.keyboard.press('Escape');
	await expect(dialog.getByText('Impor belum selesai.')).toBeVisible();
	await dialog.getByRole('button', { name: 'Kembali' }).click();
	await dialog.getByRole('button', { name: 'Lanjutkan impor' }).click();
	await expect(dialog.getByRole('heading', { name: 'Impor selesai' })).toBeVisible({
		timeout: IMPORT_TIMEOUT_MS
	});
	await expect(dialog.getByText(`${CLASS_SIZE} akun baru dibuat`)).toBeVisible();
	const [, first, ...others] = await downloadedList(page);
	const passwords = [first, ...others].map((row) => String(row?.[2]));
	expect(new Set(passwords).size).toBe(CLASS_SIZE);
	expect(passwords.every((password) => GENERATED_PASSWORD.test(password))).toBe(true);
	await signIn(page, String(first?.[0]), String(first?.[2]));
	await expect(page.getByRole('banner')).toContainText('Mahasiswa Contoh 1');
});

test('the password list warns before it is lost, and is then gone', async ({ page, baseURL }) => {
	await openStudents(page, baseURL);
	const dialog = page.getByRole('dialog');
	await chooseFile(page, await classFile(1));
	await dialog.getByRole('button', { name: 'Impor 1 mahasiswa' }).click();
	const warning = dialog.getByText('Daftar password belum diunduh.');
	await expect(dialog.getByRole('heading', { name: 'Impor selesai' })).toBeVisible();
	await dialog.getByRole('button', { name: 'Tutup', exact: true }).click();
	await expect(dialog.getByText('Tutup layar ini?')).toBeFocused();
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Kembali' }).click();
	await expect(warning).toHaveCount(0);
	await page.goBack();
	await expect(warning).toBeVisible();
	await expect(page).toHaveURL(/\/students$/);
	await dialog.getByRole('button', { name: 'Tetap tutup' }).click();
	await expect(dialog).toHaveCount(0);
	await page.getByRole('button', { name: 'Impor dari Excel' }).click();
	await expect(dialog.getByLabel('File Excel')).toBeVisible();
	await expect(dialog.getByRole('button', { name: 'Unduh daftar password' })).toHaveCount(0);
});

test('unusable files are refused with a reason', async ({ page, baseURL }) => {
	await openStudents(page, baseURL);
	const dialog = page.getByRole('dialog');
	const wrongColumns = await writeExcelFile([['Kode', 'Alamat']]).toBuffer();
	const files: [string, Buffer, RegExp][] = [
		['daftar.xlsx', Buffer.from('NIM,Nama'), /bukan file Excel yang bisa dibaca/],
		['besar.xlsx', Buffer.alloc(2 * 1024 * 1024 + 1), /terlalu besar\. Batasnya 2 MB/],
		['kolom.xlsx', wrongColumns, /Kolom NIM dan Nama tidak ditemukan/]
	];
	await page.getByRole('button', { name: 'Impor dari Excel' }).click();
	for (const [name, buffer, reason] of files) {
		const file = { name, buffer, mimeType: WORKBOOK_TYPE };
		await dialog.getByLabel('File Excel').setInputFiles(file);
		await expect(dialog.getByRole('alert')).toHaveText(reason);
		await expect(dialog.getByRole('table')).toHaveCount(0);
	}
	await expectAccessible(page);
});

test('a student is added safely by hand', async ({ page, baseURL }) => {
	await openStudents(page, baseURL);
	const dialog = page.getByRole('dialog');
	const opener = page.getByRole('button', { name: 'Tambah mahasiswa' });
	await opener.click();
	await loseNextAnswer(page);
	await addStudent(dialog, '00012345', 'Mahasiswa Contoh 1');
	await expect(dialog.getByRole('alert')).toContainText('Tidak ada sambungan ke server.');
	await expect(dialog.getByLabel('NIM')).toHaveAttribute('readonly');
	await dialog.getByRole('button', { name: 'Coba lagi' }).click();
	await expect(dialog.getByRole('definition').last()).toHaveText(GENERATED_PASSWORD);
	await dialog.getByRole('button', { name: 'Tutup', exact: true }).click();
	await dialog.getByRole('button', { name: 'Tetap tutup' }).click();
	await expect(dialog).toHaveCount(0);
	await opener.click();
	await addStudent(dialog, '00012345', 'Mahasiswa Contoh 1');
	await expect(dialog.getByText('Mahasiswa Contoh 1 sudah terdaftar')).toBeVisible();
	runSql(`update enrollments set status = 'removed'`);
	await addStudent(dialog, '00012345', 'Nama Lain');
	await expect(dialog.getByRole('alert')).toContainText('atas nama Mahasiswa Contoh 1.');
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Daftarkan Mahasiswa Contoh 1' }).click();
	await expect(dialog.getByText('jadi passwordnya tetap.')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('cell', { name: 'Mahasiswa Contoh 1' })).toBeVisible();
});

test('the screens fit the narrowest width in both languages', async ({ page, baseURL }) => {
	await openStudents(page, baseURL);
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: 640 });
	const widthOf = (target: Locator) => target.evaluate((element) => element.scrollWidth);
	const texts = [
		{ language: 'Bahasa Indonesia', open: 'Impor dari Excel', file: 'File Excel' },
		{ language: 'English', open: 'Import from Excel', file: 'Excel file' }
	];
	for (const { language, open, file } of texts) {
		const toggle = page.getByRole('button', { name: language });
		if (await toggle.isVisible()) await toggle.click();
		await page.getByRole('button', { name: open }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByLabel(file).setInputFiles(FIXTURE);
		await expect(dialog.getByRole('table')).toBeVisible();
		expect(await widthOf(page.locator('html'))).toBe(NARROWEST_WIDTH);
		expect(await dialog.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
		await expectAccessible(page);
		await page.keyboard.press('Escape');
		await expect(dialog).toHaveCount(0);
	}
});
