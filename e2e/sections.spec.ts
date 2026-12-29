import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { cfArguments, issueLecturerLink, type LinkTarget } from '../scripts/lecturer-link.ts';
import { expectAccessible } from './axe.ts';

const TARGET: LinkTarget = { kind: 'local', persistTo: '.cloudflare/state-e2e' };
const PASSWORD = 'Kopi-Tubruk-2026';
const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const LINK_TO_CATALOG = 'Isi prodi, mata kuliah, dan Semester';
const SECTION = 'Logika, Arkeologi 1A';
const TERM = 'Ganjil 2026/2027';
const NARROWEST_WIDTH = 320;
const MAXIMUM_TABS = 60;

function runSql(...statements: { sql: string; params: string[] }[]) {
	execFileSync('node_modules/.bin/cf', cfArguments(TARGET, statements), { stdio: 'pipe' });
}

async function signInAsNewLecturer(page: Page, baseURL: string | undefined): Promise<string> {
	const username = `dosen.${randomUUID().slice(0, 8)}`;
	const origin = String(baseURL);
	const link = await issueLecturerLink({ target: TARGET, username, name: 'Dosen Contoh', origin });
	await page.goto(link);
	await page.getByLabel('Password baru', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Ulangi password baru').fill(PASSWORD);
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/login$/);
	await page.getByLabel('Password').fill(PASSWORD);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kelas saya');
	return username;
}

async function post(page: Page, collection: string, body: unknown): Promise<string> {
	return page.evaluate(
		async ([path, payload]) => {
			const headers = { 'content-type': 'application/json' };
			const response = await fetch(String(path), { method: 'POST', headers, body: payload });
			const [record] = Object.values(await response.json<Record<string, { id: string }>>());
			return String(record?.id);
		},
		[`/api/${collection}`, JSON.stringify(body)]
	);
}

async function createSection(page: Page): Promise<string> {
	const programId = await post(page, 'programs', { name: 'Arkeologi' });
	const courseId = await post(page, 'courses', { name: 'Logika', programId: null });
	const termId = await post(page, 'terms', { startYear: 2026, parity: 'odd' });
	return post(page, 'sections', { programId, courseId, termId, name: '1A' });
}

async function tabTo(page: Page, target: Locator) {
	await expect(target).toBeVisible();
	for (let presses = 0; presses < MAXIMUM_TABS; presses += 1) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press('Tab');
	}
	throw new Error(`Tab never reached ${String(target)}`);
}

async function activate(page: Page, target: Locator) {
	await tabTo(page, target);
	await page.keyboard.press('Enter');
}

async function openSectionList(page: Page) {
	const toggle = page.getByRole('button', { name: 'Daftar Kelas' });
	if (await toggle.isVisible()) await activate(page, toggle);
}

async function dialogField(page: Page, label: string, value: string) {
	await page.getByRole('dialog').getByLabel(label).fill(value);
	await page.keyboard.press('Enter');
}

test.beforeEach(() => {
	const tables = ['enrollments', 'sections', 'terms', 'courses', 'programs'];
	runSql(...tables.map((table) => ({ sql: `delete from ${table}`, params: [] })));
});

test('a section is made from nothing with the keyboard alone', async ({ page, baseURL }) => {
	await signInAsNewLecturer(page, baseURL);
	await expect(page.getByText('Belum ada Kelas.')).toBeVisible();
	await expectAccessible(page);

	await activate(page, page.getByRole('button', { name: 'Buat Kelas' }));
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText('Isi ketiganya lebih dulu.')).toBeVisible();
	await expectAccessible(page);
	await activate(page, dialog.getByRole('link', { name: LINK_TO_CATALOG }));
	await expect(page).toHaveURL(/\/catalog$/);
	await expect(page.getByText('Belum ada mata kuliah.')).toBeVisible();
	await expectAccessible(page);

	await activate(page, page.getByRole('button', { name: 'Tambah prodi' }));
	await expect(dialog.getByLabel('Nama prodi')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(dialog.getByText('Isi nama.')).toBeVisible();
	await expectAccessible(page);
	await page.keyboard.type('Arkeologi');
	await page.keyboard.press('Enter');
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Tambah prodi' })).toBeFocused();

	await activate(page, page.getByRole('button', { name: 'Tambah mata kuliah' }));
	await expect(dialog.getByLabel('Untuk prodi')).toHaveValue('');
	await expectAccessible(page);
	await page.keyboard.type('Logika');
	await page.keyboard.press('Enter');
	await expect(dialog).toHaveCount(0);

	await activate(page, page.getByRole('button', { name: 'Tambah Semester' }));
	await page.keyboard.type('26');
	await page.keyboard.press('Enter');
	await expect(dialog.getByText('Isi tahun dari 2000 sampai 2099.')).toBeVisible();
	await expectAccessible(page);
	await page.keyboard.press('Control+a');
	await page.keyboard.type('2026');
	await activate(page, dialog.getByRole('button', { name: 'Simpan' }));
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('button', { name: `Ubah ${TERM}` })).toBeVisible();

	await openSectionList(page);
	await expectAccessible(page);
	await activate(page, page.getByRole('link', { name: 'Kelas saya' }));
	await activate(page, page.getByRole('button', { name: 'Buat Kelas' }));
	await expect(dialog.getByLabel('Semester')).toBeFocused();
	await activate(page, dialog.getByRole('button', { name: 'Buat Kelas' }));
	await expect(dialog.getByText('Pilih mata kuliah.')).toBeVisible();
	await expect(dialog.getByLabel('Mata kuliah')).toBeFocused();
	await expectAccessible(page);
	await page.keyboard.type('Logi');
	await tabTo(page, dialog.getByLabel('Nama kelas (contoh: 1A)'));
	await page.keyboard.type('1A');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/sections\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(SECTION);
	await expect(page.getByRole('complementary')).toContainText(TERM);
	await expect(page.getByRole('tab')).toHaveCount(0);
	await expectAccessible(page);
	await openSectionList(page);
	await expect(page.getByRole('link', { name: SECTION })).toHaveAttribute('aria-current', 'page');
	await expectAccessible(page);
});

test('a twin section is refused, and a rename shows everywhere', async ({ page, baseURL }) => {
	await signInAsNewLecturer(page, baseURL);
	const sectionId = await createSection(page);
	await page.reload();
	await expect(page.getByRole('link', { name: 'Logika Arkeologi 1A' })).toBeVisible();
	await expectAccessible(page);

	await page.getByRole('button', { name: 'Buat Kelas' }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Mata kuliah').selectOption('Logika');
	await dialogField(page, 'Nama kelas (contoh: 1A)', ' 1a');
	await expect(dialog.getByRole('alert')).toContainText('Kelas ini sudah ada.');
	await expectAccessible(page);
	await dialogField(page, 'Nama kelas (contoh: 1A)', '1B');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Logika, Arkeologi 1B');

	await page.goto(`/sections/${sectionId}`);
	const name = page.getByLabel('Nama kelas (contoh: 1A)');
	await name.fill('1b');
	await name.press('Enter');
	await expect(page.getByText(/^Nama kelas ini sudah dipakai/)).toBeVisible();
	await expect(name).toBeFocused();
	await expectAccessible(page);
	await name.fill('2A');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Logika, Arkeologi 2A');
	await openSectionList(page);
	await expect(page.getByRole('link', { name: 'Logika, Arkeologi 2A' })).toBeVisible();
});

test('data in use names its users, and unused data can go', async ({ page, baseURL }) => {
	await signInAsNewLecturer(page, baseURL);
	const sectionId = await createSection(page);
	await page.goto('/catalog');
	const dialog = page.getByRole('dialog');

	for (const name of ['Arkeologi', 'Logika (Semua prodi (gabungan))', TERM]) {
		await page.getByRole('button', { name: `Hapus ${name}`, exact: true }).click();
		await expect(dialog).toHaveAccessibleName(`Hapus ${name}?`);
		await dialog.getByRole('button', { name: 'Hapus' }).click();
		await expect(dialog).toHaveAccessibleName(`${name} masih dipakai`);
		await expect(dialog.getByRole('listitem')).toHaveText([`${SECTION}, ${TERM}`]);
		await expect(dialog.getByRole('button', { name: 'Tutup' }).first()).toBeFocused();
		await expectAccessible(page);
		await page.keyboard.press('Enter');
		await expect(dialog).toHaveCount(0);
	}

	await page.goto(`/sections/${sectionId}`);
	await page.getByRole('button', { name: 'Hapus Kelas' }).click();
	await expect(dialog).toHaveAccessibleName(`Hapus ${SECTION}?`);
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Hapus' }).click();
	await expect(page.getByText('Belum ada Kelas.')).toBeVisible();
	await page.goto('/catalog');
	await activate(page, page.getByRole('button', { name: `Hapus ${TERM}` }));
	await expectAccessible(page);
	await activate(page, dialog.getByRole('button', { name: 'Hapus' }));
	await expect(page.getByText('Belum ada Semester.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Tambah Semester' })).toBeFocused();
});

test('a program, a course of one program and a term are renamed', async ({ page, baseURL }) => {
	await signInAsNewLecturer(page, baseURL);
	await createSection(page);
	await page.goto('/catalog');
	const dialog = page.getByRole('dialog');

	await page.getByRole('button', { name: 'Tambah mata kuliah' }).click();
	await dialog.getByLabel('Nama mata kuliah').fill('Statistika');
	await dialog.getByLabel('Untuk prodi').selectOption('Arkeologi');
	await dialog.getByRole('button', { name: 'Simpan' }).click();
	await page.getByRole('button', { name: 'Ubah Statistika (Arkeologi)' }).click();
	await expect(dialog.getByLabel('Untuk prodi')).toHaveCount(0);
	await dialogField(page, 'Nama mata kuliah', 'Retorika');
	await expect(page.getByRole('button', { name: 'Ubah Retorika (Arkeologi)' })).toBeFocused();

	await page.getByRole('button', { name: 'Ubah Arkeologi', exact: true }).click();
	await dialogField(page, 'Nama prodi', 'Astronomi');
	await expect(page.getByRole('button', { name: 'Ubah Retorika (Astronomi)' })).toBeVisible();

	await page.getByRole('button', { name: `Ubah ${TERM}` }).click();
	await expect(dialog.getByLabel('Tahun ajaran mulai')).toHaveValue('2026');
	await dialog.getByLabel('Ganjil atau genap').selectOption('Genap');
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Simpan' }).click();
	await expect(page.getByRole('button', { name: 'Ubah Genap 2026/2027' })).toBeVisible();

	await page.getByRole('button', { name: 'Tambah prodi' }).click();
	await dialogField(page, 'Nama prodi', 'ASTRONOMI');
	await expect(dialog.getByRole('alert')).toHaveText('Prodi ini sudah ada.');

	await page.goto('/');
	await page.getByRole('button', { name: 'Buat Kelas' }).click();
	await dialog.getByLabel('Mata kuliah').selectOption('Retorika (Astronomi)');
	await expect(dialog.getByLabel('Prodi').locator('option:checked')).toHaveText('Astronomi');
});

test('a closed section looks like one that does not exist', async ({ page, baseURL }) => {
	await signInAsNewLecturer(page, baseURL);
	const sectionId = await createSection(page);
	await page.context().clearCookies();
	await page.goto(`/sections/${sectionId}`);
	await expect(page).toHaveURL(/\/login$/);
	const username = await signInAsNewLecturer(page, baseURL);

	const seen: string[] = [];
	for (const id of [sectionId, MISSING_ID]) {
		await page.goto(`/sections/${id}`);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kelas tidak ditemukan');
		await expect(page).toHaveTitle('Kelas tidak ditemukan | LMS');
		seen.push(await page.getByRole('main').innerText());
	}
	expect(seen[0]).toBe(seen[1]);
	await expectAccessible(page);

	runSql(
		{ sql: `update users set role = 'student' where username = ?`, params: [username] },
		{
			sql: `insert into enrollments (id, section_id, student_id, status, created_at, updated_at) select ?, ?, id, 'active', 0, 0 from users where username = ?`,
			params: [randomUUID(), sectionId, username]
		}
	);
	await page.goto(`/sections/${sectionId}`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(SECTION);
	await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);
	await expectAccessible(page);
	await page.goto('/catalog');
	await expect(page).toHaveURL(/\/$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Selamat datang di LMS');
});

test('the screens fit the narrowest width in both languages', async ({ page, baseURL }) => {
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: 640 });
	const contentWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
	await signInAsNewLecturer(page, baseURL);
	const sectionId = await createSection(page);

	for (const language of ['Bahasa Indonesia', 'English']) {
		const toggle = page.getByRole('button', { name: language });
		if (await toggle.isVisible()) await toggle.click();
		for (const path of ['/', '/catalog', `/sections/${sectionId}`]) {
			await page.goto(path);
			await expect(page.getByRole('main')).toContainText('Logika');
			expect(await contentWidth()).toBe(NARROWEST_WIDTH);
			await expect(page.locator('body')).not.toContainText(/rombel/i);
		}
	}
	await page.goto('/');
	await page.getByRole('button', { name: 'Create class' }).click();
	await expect(page.getByLabel('Semester')).toContainText('Odd 2026/2027');
	expect(await contentWidth()).toBe(NARROWEST_WIDTH);
});
