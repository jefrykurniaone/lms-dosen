import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	signInAsNewLecturer,
	signInAsStudent,
	type SampleStudent
} from './classroom.ts';

type Learner = SampleStudent & { page: Page };
type Sent = { submission: { submittedAt: string } };

const TITLE = 'Esai Logika';
const LINK = 'https://youtu.be/abc123';
const DUE = '2090-01-05T23:59:59.999+07:00';
const NARROWEST_WIDTH = 320;
const NARROW_HEIGHT = 640;
const DESTRUCTIVE = 'rgb(179, 38, 30)';
const DELETED_COUNT = 'Jumlah jawaban yang ikut terhapus:';
const SUBMISSIONS = '**/submissions';

test.afterEach(clearCoursework);

function originOf(): string {
	return new URL(String(test.info().project.use.baseURL)).origin;
}

async function call<T>(page: Page, method: string, path: string, data?: object | Buffer) {
	const type = Buffer.isBuffer(data) ? 'application/octet-stream' : 'application/json';
	const headers = { origin: originOf(), 'content-type': type };
	const response = await page.request.fetch(path, { method, data, headers });
	expect(response.ok(), `${method} ${path}`).toBe(true);
	return (response.status() === 204 ? undefined : await response.json()) as T;
}

async function openClass(page: Page, browser: Browser, kind: string, studentCount: number) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const list = `/sections/${section.id}/assignments`;
	const data = { title: TITLE, instructions: '', kind, dueAt: DUE, attachmentFileIds: [] };
	const base = `/api/sections/${section.id}/assignments`;
	const { assignment } = await call<{ assignment: { id: string } }>(page, 'POST', base, data);
	const learners: Learner[] = [];
	for (let index = 0; index < studentCount; index += 1) {
		const student = await addSampleStudent(page, section.id);
		const context = await browser.newContext({ viewport: page.viewportSize() });
		const reader = await context.newPage();
		await signInAsStudent(reader, student);
		learners.push({ ...student, page: reader });
	}
	const address = `${list}/${assignment.id}`;
	const api = `${base}/${assignment.id}`;
	return { sectionId: section.id, list, address, api, learners };
}

async function uploadPdf(page: Page, sectionId: string): Promise<string> {
	const path = `/api/sections/${sectionId}/files?name=esai.pdf`;
	const bytes = readFileSync('e2e/fixtures/three-pages.pdf');
	const { file } = await call<{ file: { id: string } }>(page, 'POST', path, bytes);
	return file.id;
}

function handIn({ page }: Learner, api: string, items: object[] = [{ url: LINK }]) {
	return call<Sent>(page, 'PUT', `${api}/submissions/mine`, { revision: null, items });
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const statusList = (page: Page) => page.getByRole('region', { name: 'Pengumpulan' });
const headings = (page: Page) => statusList(page).getByRole('heading', { level: 4 });
const rowOf = (page: Page, name: string) =>
	statusList(page)
		.getByRole('article')
		.filter({ has: page.getByRole('heading', { name }) });

async function expectFilters(page: Page, names: string[], pressed: string) {
	const group = page.getByRole('group', { name: 'Saring menurut status' });
	await expect(group.getByRole('button')).toHaveText(names);
	await expect(group.getByRole('button', { pressed: true })).toHaveText(pressed);
}

const backToAssignment = (page: Page) => page.getByRole('link', { name: 'Kembali ke tugas' });

async function expectReturnFromViewer(page: Page, { name }: Learner, filtered: string) {
	const row = rowOf(page, name);
	const marked = new RegExp(`${filtered.replace('?', '\\?')}#owner-.+$`);
	const fileLink = row.getByRole('link', { name: 'esai.pdf', exact: true });
	await fileLink.click();
	await expect(page.getByRole('heading', { level: 2, name: 'esai.pdf' })).toBeVisible();
	await expect(page).toHaveURL(/\?assignment=/);
	const menu = page.getByRole('navigation', { name: 'Menu Kelas' });
	await expect(menu.locator('[aria-current]')).toHaveText('Tugas');
	await backToAssignment(page).click();
	await expect(page).toHaveURL(marked);
	await expect(row).toBeFocused();

	await fileLink.click();
	await expect(page.getByRole('heading', { level: 2, name: 'esai.pdf' })).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL(marked);
	await expect(row).toBeFocused();
}

async function createGroupOf(page: Page, learners: Learner[]) {
	await expect(page.getByLabel('Nama kelompok baru')).toHaveValue('Kelompok 1');
	await button(page, 'Tambah kelompok').click();
	for (const { studentNumber } of learners) {
		const choice = page.getByRole('combobox', { name: new RegExp(studentNumber) });
		await choice.click();
		await choice.selectOption({ label: 'Kelompok 1' });
		await expect(choice.locator('option:checked')).toHaveText('Kelompok 1');
	}
	await expect(page.getByRole('heading', { name: 'Kelompok 1 (2)' })).toBeVisible();
}

test('one member hands in for the group, and one row says so', async ({ page, browser }) => {
	const { address, learners } = await openClass(page, browser, 'group', 2);
	const [sender, mate] = learners as [Learner, Learner];
	await page.goto(address);
	await expect(statusList(page)).toContainText('Belum ada kelompok untuk tugas ini.');
	await statusList(page).getByText('Belum punya kelompok (2)').click();
	for (const { studentNumber } of learners) {
		const listed = statusList(page).getByRole('listitem').filter({ hasText: studentNumber });
		await expect(listed).toBeVisible();
	}
	await expectAccessible(page);
	await createGroupOf(page, learners);

	await sender.page.goto(address);
	const chooser = sender.page.waitForEvent('filechooser');
	await button(sender.page, 'Pilih file').click();
	await (await chooser).setFiles('e2e/fixtures/three-pages.pdf');
	await expect(button(sender.page, 'Ganti file')).toBeVisible();
	await button(sender.page, 'Kumpulkan').click();
	await expect(sender.page.getByRole('heading', { name: 'Sudah dikumpulkan' })).toBeVisible();
	await mate.page.goto(address);
	await expect(mate.page.getByRole('link', { name: 'Unduh three-pages.pdf' })).toBeVisible();
	await expect(mate.page.getByRole('definition').filter({ hasText: sender.name })).toBeVisible();

	await button(page, 'Muat ulang daftar').click();
	await expect(statusList(page)).toContainText('Daftar sudah diperbarui.');
	await expect(headings(page)).toHaveText(['Kelompok 1']);
	const row = rowOf(page, 'Kelompok 1');
	await expect(row).toContainText('Sudah mengumpulkan');
	await expect(row).toContainText(`Dikirim oleh ${sender.name}`);
	await expect(row).toContainText(mate.name);
	await expectFilters(page, ['Semua (1)', 'Sudah (1)', 'Terlambat (0)', 'Belum (0)'], 'Semua (1)');
	await expect(statusList(page).getByText('Belum punya kelompok')).toHaveCount(0);
});

test('the filter survives a visit to the PDF viewer', async ({ page, browser }) => {
	const opened = await openClass(page, browser, 'individual', 3);
	const { sectionId, address, list, api, learners } = opened;
	const [early, late, absent] = learners as [Learner, Learner, Learner];
	const fileId = await uploadPdf(early.page, sectionId);
	const { submission } = await handIn(early, api, [{ fileId }]);
	await call(page, 'PATCH', api, { dueAt: submission.submittedAt });
	await handIn(late, api);

	await page.goto(address);
	const names = ['Semua (3)', 'Sudah (1)', 'Terlambat (1)', 'Belum (1)'];
	await expectFilters(page, names, 'Semua (3)');
	await expect(headings(page)).toHaveCount(3);
	await expect(rowOf(page, late.name).getByRole('link', { name: LINK })).toHaveAttribute(
		'target',
		'_blank'
	);
	await expect(rowOf(page, absent.name)).toContainText('Belum mengumpulkan');
	await expect(rowOf(page, late.name).getByText('Terlambat')).toHaveCSS('color', DESTRUCTIVE);
	await expectAccessible(page);

	await button(page, 'Terlambat (1)').press('Enter');
	await expectFilters(page, names, 'Terlambat (1)');
	await expect(button(page, 'Terlambat (1)')).toBeFocused();
	await expect(page).toHaveURL(`${address}?status=late`);
	await expect(headings(page)).toHaveText([`${late.name} ${late.studentNumber}`]);
	const result = 'Terlambat: ditampilkan 1 dari 3 baris.';
	await expect(page.getByRole('status').filter({ hasText: result })).toBeVisible();

	await button(page, 'Sudah (1)').click();
	await expectReturnFromViewer(page, early, `${address}?status=submitted`);
	await expectFilters(page, names, 'Sudah (1)');
	await expect(headings(page)).toHaveText([`${early.name} ${early.studentNumber}`]);

	const viewer = `/sections/${sectionId}/files/${fileId}?assignment=${crypto.randomUUID()}`;
	await page.goto(viewer);
	await expect(page.getByRole('heading', { level: 2, name: 'esai.pdf' })).toBeVisible();
	await expect(backToAssignment(page)).toHaveAttribute('href', list);
	await page.goto(`${address}?status=semua`);
	await expectFilters(page, names, 'Semua (3)');
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: NARROW_HEIGHT });
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(NARROWEST_WIDTH);
	await expectAccessible(page);
});

test('deleting asks again when a submission arrives meanwhile', async ({ page, browser }) => {
	const { address, list, api, learners } = await openClass(page, browser, 'individual', 2);
	const [first, second] = learners as [Learner, Learner];
	await handIn(first, api);
	await page.goto(address);
	await expect(headings(page)).toHaveCount(2);
	const listFailure = statusList(page).getByRole('alert');
	await page.route(SUBMISSIONS, (route) => route.abort('connectionfailed'));
	await button(page, 'Muat ulang daftar').click();
	await expect(listFailure).toContainText('gagal dimuat');
	const trigger = button(page, 'Hapus tugas');
	const dialog = page.getByRole('dialog', { name: `Hapus ${TITLE}?` });
	await trigger.click();
	await expect(dialog.getByRole('alert')).toContainText('Tidak ada sambungan');
	await page.unroute(SUBMISSIONS);
	await dialog.getByRole('button', { name: 'Coba lagi' }).click();
	await expect(dialog).toContainText('File yang terhapus tidak bisa dikembalikan.');
	await expect(dialog).toContainText(`${DELETED_COUNT} 1.`);
	await dialog.getByRole('button', { name: 'Batal' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(trigger).toBeFocused();
	await button(page, 'Muat ulang daftar').click();
	await expect(listFailure).toHaveCount(0);

	await trigger.click();
	await expect(dialog).toContainText(`${DELETED_COUNT} 1.`);
	await handIn(second, api);
	await dialog.getByRole('button', { name: 'Hapus', exact: true }).click();
	await expect(dialog.getByRole('alert')).toContainText('belum ada yang dihapus');
	await expect(dialog).toContainText(`${DELETED_COUNT} 2.`);
	await expectAccessible(page);
	await call(page, 'GET', api);

	await dialog.getByRole('button', { name: 'Hapus', exact: true }).click();
	await expect(page).toHaveURL(list);
	await expect(page.getByText(`Tugas ${TITLE} dihapus.`)).toBeVisible();
	await expect(page.getByText('Belum ada tugas.')).toBeVisible();
	await expect(page.locator('#content')).toBeFocused();
});

test('an assignment that is already gone leads back to the list', async ({ page, browser }) => {
	const { address, list, api } = await openClass(page, browser, 'individual', 0);
	await page.goto(address);
	await expect(statusList(page)).toContainText('Belum ada mahasiswa aktif di Kelas ini.');
	await button(page, 'Hapus tugas').click();
	const dialog = page.getByRole('dialog', { name: `Hapus ${TITLE}?` });
	await expect(dialog).toContainText(`${DELETED_COUNT} 0.`);
	await call(page, 'DELETE', `${api}?submissionCount=0`);
	await dialog.getByRole('button', { name: 'Hapus', exact: true }).click();
	await expect(page).toHaveURL(list);
	await expect(page.getByText(`Tugas ${TITLE} sudah tidak ada.`)).toBeVisible();
	await expect(page.locator('#content')).toBeFocused();
});

test('a reload never sends back a student who was moved elsewhere', async ({ page, browser }) => {
	const { address, api, learners } = await openClass(page, browser, 'group', 1);
	const [{ studentNumber }] = learners as [Learner];
	type Made = { group: { id: string } };
	const { group } = await call<Made>(page, 'POST', `${api}/groups`, { name: 'Kelompok 1' });
	await page.goto(address);
	const choice = page.getByRole('combobox', { name: new RegExp(studentNumber) });
	await expect(choice).toBeVisible();
	type Roster = { ungroupedStudents: { id: string }[] };
	const { ungroupedStudents } = await call<Roster>(page, 'GET', `${api}/groups`);
	const membership = `${api}/group-memberships/${ungroupedStudents[0]!.id}`;
	await call(page, 'PUT', membership, { groupId: group.id });
	const gate = Promise.withResolvers<void>();
	await page.route('**/assignments/*/groups', async (route) => {
		await gate.promise;
		await route.continue();
	});
	const sent: string[] = [];
	page.on('request', (request) => {
		if (request.url().includes('/group-memberships/')) sent.push(request.method());
	});

	await button(page, 'Muat ulang daftar').click();
	await choice.focus();
	gate.resolve();
	await expect(page.getByRole('heading', { name: 'Kelompok 1 (1)' })).toBeVisible();
	await expect(statusList(page)).toContainText('Daftar sudah diperbarui.');

	expect(sent).toEqual([]);
});

test('a link handed in twice is listed twice', async ({ page, browser }) => {
	const { address, api, learners } = await openClass(page, browser, 'individual', 1);
	const [sender] = learners as [Learner];
	await handIn(sender, api, [{ url: LINK }, { url: LINK }]);

	await page.goto(address);

	await expect(rowOf(page, sender.name).getByRole('link', { name: LINK })).toHaveCount(2);
});
