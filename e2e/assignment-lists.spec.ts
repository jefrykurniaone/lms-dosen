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

const DUE = '2090-01-05T23:59:59.999+07:00';
const LINK = 'https://youtu.be/abc123';
const OTHER_LINK = 'https://youtu.be/lain';
const GROUP = 'Kelompok 1';
const UNGROUPED = 'Belum punya kelompok';
const NO_MEMBERS = 'Tidak ada anggota aktif.';
const SHORT_HEIGHT = 500;
const SAME_PLACE_PIXELS = 2;
const GROUP_READS = '**/assignments/*/groups';
const STATUS_READS = '**/assignments/*/submissions';
const ASSIGNMENT_READS = '**/api/sections/*/assignments/*';

test.afterEach(clearCoursework);

async function call<T>(page: Page, method: string, path: string, data?: object): Promise<T> {
	const origin = new URL(String(test.info().project.use.baseURL)).origin;
	const response = await page.request.fetch(path, { method, data, headers: { origin } });
	expect(response.ok(), `${method} ${path}`).toBe(true);
	return (response.status() === 204 ? undefined : await response.json()) as T;
}

async function openClass(page: Page, studentCount: number) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const students: SampleStudent[] = [];
	for (let index = 0; index < studentCount; index += 1) {
		students.push(await addSampleStudent(page, section.id));
	}
	return { sectionId: section.id, students };
}

async function addAssignment(page: Page, sectionId: string, title = 'Esai Logika') {
	const base = `/api/sections/${sectionId}/assignments`;
	const data = { title, instructions: '', kind: 'group', dueAt: DUE, attachmentFileIds: [] };
	const { assignment } = await call<{ assignment: { id: string } }>(page, 'POST', base, data);
	const address = `/sections/${sectionId}/assignments/${assignment.id}`;
	return { address, api: `${base}/${assignment.id}` };
}

async function addGroup(page: Page, api: string, name = GROUP): Promise<string> {
	const made = await call<{ group: { id: string } }>(page, 'POST', `${api}/groups`, { name });
	return made.group.id;
}

async function place(page: Page, api: string, student: SampleStudent, groupId: string) {
	type Roster = { ungroupedStudents: { id: string; studentNumber: string }[] };
	const { ungroupedStudents } = await call<Roster>(page, 'GET', `${api}/groups`);
	const found = ungroupedStudents.find((other) => other.studentNumber === student.studentNumber);
	await call(page, 'PUT', `${api}/group-memberships/${found!.id}`, { groupId });
}

async function readerOf(page: Page, browser: Browser, student: SampleStudent) {
	const context = await browser.newContext({ viewport: page.viewportSize() });
	const reader = await context.newPage();
	await signInAsStudent(reader, student);
	return reader;
}

function handIn(reader: Page, api: string) {
	const body = { revision: null, items: [{ url: LINK }] };
	return call(reader, 'PUT', `${api}/submissions/mine`, body);
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const statusList = (page: Page) => page.getByRole('region', { name: 'Pengumpulan' });
const editor = (page: Page) => page.getByRole('region', { name: 'Kelompok', exact: true });
const rows = (page: Page) => statusList(page).getByRole('article');
const rowOf = (page: Page, name: string) =>
	rows(page).filter({ has: page.getByRole('heading', { name, exact: true }) });
const nameField = (page: Page) => page.getByLabel('Nama kelompok baru');

async function pick(page: Page, { studentNumber }: SampleStudent, group: string) {
	const choice = page.getByRole('combobox', { name: new RegExp(studentNumber) });
	await choice.click();
	await choice.selectOption({ label: group });
}

async function answer(page: Page, question: string, action: string) {
	const dialog = page.getByRole('dialog', { name: question, exact: true });
	await dialog.getByRole('button', { name: action, exact: true }).click();
	await expect(dialog).toHaveCount(0);
}

async function rename(page: Page, from: string, to: string) {
	await button(page, `Ubah nama ${from}`).click();
	await page.getByRole('dialog').getByLabel('Nama kelompok').fill(to);
	await answer(page, `Ubah nama ${from}`, 'Simpan');
}

async function expectList(page: Page, count: number) {
	await expect(rows(page)).toHaveCount(count);
	const pressed = statusList(page).getByRole('button', { pressed: true });
	await expect(pressed).toHaveText(`Belum (${count})`);
	await expect(page).toHaveURL(/\?status=missing$/);
}

test('every change of the groups shows in the submission list at once', async ({ page }) => {
	const { sectionId, students } = await openClass(page, 2);
	const [first, second] = students as [SampleStudent, SampleStudent];
	const source = await addAssignment(page, sectionId, 'Poster Logika');
	await place(page, source.api, second, await addGroup(page, source.api, 'Salinan'));
	const { address } = await addAssignment(page, sectionId);
	await page.goto(`${address}?status=missing`);
	await expect(statusList(page)).toContainText('Belum ada kelompok untuk tugas ini.');

	await button(page, 'Salin dari tugas lain').click();
	await answer(page, 'Salin kelompok dari tugas lain', 'Salin');
	await expect(rowOf(page, 'Salinan')).toContainText(`Anggota: ${second.name}`);
	await expectList(page, 1);
	await button(page, 'Tambah kelompok').click();
	await expect(rowOf(page, GROUP)).toContainText(NO_MEMBERS);
	await expectList(page, 2);
	await pick(page, first, GROUP);
	await expect(rowOf(page, GROUP)).toContainText(`Anggota: ${first.name}`);
	await rename(page, GROUP, 'Kelompok Dua');
	await expect(rowOf(page, 'Kelompok Dua')).toContainText(`Anggota: ${first.name}`);
	await expect(rowOf(page, GROUP)).toHaveCount(0);
	await pick(page, first, UNGROUPED);
	await expect(rowOf(page, 'Kelompok Dua')).toContainText(NO_MEMBERS);
	await button(page, 'Hapus Kelompok Dua').click();
	await answer(page, 'Hapus Kelompok Dua?', 'Hapus');
	await expect(rowOf(page, 'Kelompok Dua')).toHaveCount(0);
	await expectList(page, 1);
	await expectAccessible(page);
});

test('a reload brings the groups too, so a move is explained', async ({ page, browser }) => {
	const { sectionId, students } = await openClass(page, 1);
	const [sender] = students as [SampleStudent];
	const { address, api } = await addAssignment(page, sectionId);
	await place(page, api, sender, await addGroup(page, api));
	await page.goto(address);
	await expect(heading(page, `${GROUP} (1)`)).toBeVisible();
	await handIn(await readerOf(page, browser, sender), api);
	const kept = page.getByText('Sudah ada jawaban, kelompok ini tidak bisa dihapus.');
	await expect(kept).toHaveCount(0);

	await button(page, 'Muat ulang daftar').click();
	await expect(rowOf(page, GROUP)).toContainText('Sudah mengumpulkan');
	await expect(kept).toBeVisible();
	await pick(page, sender, UNGROUPED);
	const question = `Keluarkan ${sender.name} dari ${GROUP}?`;
	const dialog = page.getByRole('dialog', { name: question, exact: true });
	await expect(dialog).toContainText(`Jawaban ${GROUP} tetap milik ${GROUP}.`);
	await expectAccessible(page);
});

test('a list that cannot be read stays, and the change still counts', async ({ page }) => {
	const { sectionId } = await openClass(page, 1);
	const { address, api } = await addAssignment(page, sectionId);
	await addGroup(page, api);
	await page.goto(address);
	await expect(heading(page, `${GROUP} (0)`)).toBeVisible();
	await page.route(GROUP_READS, (route) =>
		route.request().method() === 'GET' ? route.abort('connectionfailed') : route.continue()
	);

	await button(page, 'Tambah kelompok').click();
	const groupsFailure = editor(page).getByRole('alert').filter({ hasText: 'tidak bisa dimuat' });
	await expect(groupsFailure).toBeVisible();
	await expect(page.getByRole('status').filter({ hasText: 'Kelompok 2 dibuat.' })).toBeVisible();
	await expect(heading(page, `${GROUP} (0)`)).toBeVisible();
	await expect(rows(page)).toHaveCount(2);
	await expectAccessible(page);
	await page.unroute(GROUP_READS);
	await button(page, 'Coba lagi').click();
	await expect(groupsFailure).toHaveCount(0);
	await expect(heading(page, 'Kelompok 2 (0)')).toBeVisible();

	await page.route(STATUS_READS, (route) => route.abort('connectionfailed'));
	await rename(page, 'Kelompok 2', 'Kelompok Dua');
	await expect(page.locator('[data-sonner-toast]')).toContainText('menjadi Kelompok Dua.');
	await expect(heading(page, 'Kelompok Dua (0)')).toBeVisible();
	await expect(statusList(page).getByRole('alert')).toContainText('gagal dimuat');
	await expect(rowOf(page, 'Kelompok 2')).toBeVisible();
});

async function topOf(locator: Locator): Promise<number> {
	return (await locator.boundingBox())!.y;
}

async function expectStill(target: Locator, change: () => Promise<void>) {
	const before = await topOf(target);
	await change();
	expect(Math.abs((await topOf(target)) - before)).toBeLessThanOrEqual(SAME_PLACE_PIXELS);
}

test('the lecturer keeps their place while the lists change length', async ({ page }) => {
	await page.setViewportSize({ width: page.viewportSize()!.width, height: SHORT_HEIGHT });
	const { sectionId } = await openClass(page, 3);
	const { address, api } = await addAssignment(page, sectionId);
	await page.goto(address);
	await expect(statusList(page)).toContainText('Belum ada kelompok untuk tugas ini.');
	await page.addStyleTag({ content: '* { overflow-anchor: none !important }' });
	await expect(nameField(page)).toHaveValue(GROUP);
	await nameField(page).evaluate((element) => element.scrollIntoView({ block: 'center' }));

	for (const count of [1, 2]) {
		await expectStill(nameField(page), async () => {
			await nameField(page).press('Enter');
			await expect(rows(page)).toHaveCount(count);
			await expect(nameField(page)).toHaveValue(`Kelompok ${count + 1}`);
		});
		await expect(nameField(page)).toBeFocused();
	}
	await addGroup(page, api, 'Kelompok Baru');
	const reload = button(page, 'Muat ulang daftar');
	await reload.focus();
	await expectStill(reload, async () => {
		await reload.press('Enter');
		await expect(rows(page)).toHaveCount(3);
		await expect(heading(page, 'Kelompok Baru (0)')).toBeVisible();
	});
	await expect(reload).toBeFocused();
});

test('a rename keeps the rows in place and a delete moves on to a neighbour', async ({ page }) => {
	const { sectionId } = await openClass(page, 0);
	const { address, api } = await addAssignment(page, sectionId);
	for (const name of [GROUP, 'Kelompok 2']) await addGroup(page, api, name);
	await page.goto(address);
	await button(page, 'Tambah kelompok').click();
	await expect(editor(page)).toContainText('Kelompok 3 dibuat.');
	const row = heading(page, `${UNGROUPED} (0)`);
	await button(page, `Ubah nama ${GROUP}`).scrollIntoViewIfNeeded();
	const before = await topOf(row);
	await button(page, `Ubah nama ${GROUP}`).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	expect(await topOf(row)).toBe(before);
	await page.getByRole('dialog').getByLabel('Nama kelompok').fill('Kelompok 0');
	await answer(page, `Ubah nama ${GROUP}`, 'Simpan');
	expect(await topOf(row)).toBe(before);
	const deletions = [
		['Kelompok 2', 'Kelompok 3 (0)'],
		['Kelompok 3', 'Kelompok 0 (0)'],
		['Kelompok 0', `${UNGROUPED} (0)`]
	] as const;
	for (const [name, next] of deletions) {
		await button(page, `Hapus ${name}`).click();
		await answer(page, `Hapus ${name}?`, 'Hapus');
		await expect(heading(page, next)).toBeFocused();
		await expect(heading(page, next)).toBeInViewport();
	}
});

test('a group renamed meanwhile is not another group', async ({ page, browser }) => {
	const { sectionId, students } = await openClass(page, 2);
	const [late, sender] = students as [SampleStudent, SampleStudent];
	const { address, api } = await addAssignment(page, sectionId);
	const groupId = await addGroup(page, api);
	for (const student of students) await place(page, api, student, groupId);
	const reader = await readerOf(page, browser, late);
	await reader.goto(address);
	await button(reader, 'Tambah link YouTube').click();
	await reader.getByRole('textbox', { name: 'Link YouTube 2' }).fill(OTHER_LINK);
	await call(page, 'PATCH', `${api}/groups/${groupId}`, { name: 'Kelompok Baru' });
	await handIn(await readerOf(page, browser, sender), api);
	const mine = await call<{ group: object }>(reader, 'GET', `${api}/submissions/mine`);
	expect(mine.group).toMatchObject({ id: groupId, name: 'Kelompok Baru' });
	await reader.route(ASSIGNMENT_READS, (route) => route.abort('connectionfailed'));

	await button(reader, 'Kumpulkan').click();
	const refusal = reader.getByRole('alert').filter({ hasText: 'Belum terkirim' });
	await expect(refusal).toContainText(`diganti oleh ${sender.name}`);
	await expect(refusal).not.toContainText('Anda sekarang di');
});

test('a failed upload holds a new material and says why', async ({ page }) => {
	const { sectionId } = await openClass(page, 0);
	await page.goto(`/sections/${sectionId}`);
	await button(page, 'Tambah materi').click();
	const dialog = page.getByRole('dialog', { name: 'Tambah materi' });
	await page.route('**/files?*', (route) => route.abort('connectionfailed'));
	const chooser = page.waitForEvent('filechooser');
	await button(page, 'Pilih file').click();
	const buffer = Buffer.from('%PDF-1.7\ncontoh');
	await (await chooser).setFiles({ name: 'contoh.pdf', mimeType: 'application/pdf', buffer });
	await expect(dialog.getByRole('button', { name: 'Coba lagi' })).toBeVisible();
	const held = dialog.getByText('Belum disimpan. Selesaikan dulu unggahan yang bermasalah');
	await expect(held).toHaveCount(0);

	await button(page, 'Simpan materi').click();
	await expect(held).toBeVisible();
	await expect(button(page, 'Pilih file')).toBeFocused();
	await expectAccessible(page);
	await button(page, 'Hapus file').click();
	await expect(held).toHaveCount(0);
});
