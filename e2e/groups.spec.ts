import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { cfArguments } from '../scripts/lecturer-link.ts';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	signInAsNewLecturer,
	type SampleSection,
	type SampleStudent
} from './classroom.ts';

const DUE = '2090-01-05T23:59:59.999+07:00';
const NARROWEST_WIDTH = 320;
const NARROW_HEIGHT = 640;
const TAB_LIMIT = 120;
const LONG_NAME = 'panjang'.repeat(14);
const LIST_WIDTH = 672;
const UNSAVED = 'Belum disimpan. Tekan Enter.';

test.afterEach(clearCoursework);

async function post<T>(page: Page, path: string, data: object, method = 'POST'): Promise<T> {
	const origin = new URL(page.url()).origin;
	const response = await page.request.fetch(path, { method, data, headers: { origin } });
	expect(response.ok(), `${method} ${path}`).toBe(true);
	return (await response.json()) as T;
}

async function openClass(page: Page, studentCount: number) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const students: SampleStudent[] = [];
	for (let index = 0; index < studentCount; index += 1) {
		students.push(await addSampleStudent(page, section.id));
	}
	students.sort((one, other) => one.studentNumber.localeCompare(other.studentNumber));
	await page.goto(`/sections/${section.id}`);
	return { section, students };
}

async function addAssignment(page: Page, section: SampleSection, title: string) {
	const base = `/api/sections/${section.id}/assignments`;
	const data = { title, instructions: '', kind: 'group', dueAt: DUE, attachmentFileIds: [] };
	const { assignment } = await post<{ assignment: { id: string } }>(page, base, data);
	const address = `/sections/${section.id}/assignments/${assignment.id}`;
	return { id: assignment.id, address, api: `${base}/${assignment.id}` };
}

async function tabTo(page: Page, target: Locator) {
	await expect(target).toBeVisible();
	const isFocused = () => target.evaluate((element) => element === document.activeElement);
	for (let presses = 0; presses < TAB_LIMIT && !(await isFocused()); presses += 1) {
		await page.keyboard.press('Tab');
	}
	await expect(target).toBeFocused();
}

async function press(page: Page, target: Locator, ...keys: string[]) {
	await tabTo(page, target);
	for (const key of keys) await page.keyboard.press(key);
}

function choiceOf(page: Page, { studentNumber }: SampleStudent): Locator {
	return page.getByRole('combobox', { name: new RegExp(studentNumber) });
}

async function pick(page: Page, student: SampleStudent, group: string) {
	await choiceOf(page, student).click();
	await choiceOf(page, student).selectOption({ label: group });
}

function heading(page: Page, name: string): Locator {
	return page.getByRole('heading', { name, exact: true });
}

async function expectChoice(page: Page, student: SampleStudent, group: string) {
	await expect(choiceOf(page, student).locator('option:checked')).toHaveText(group);
}

async function createTwoGroups(page: Page) {
	const name = page.getByLabel('Nama kelompok baru');
	await expect(name).toHaveValue('Kelompok 1');
	await press(page, name, 'Enter');
	await expect(heading(page, 'Kelompok 1 (0)')).toBeVisible();
	await expect(page.getByRole('status').filter({ hasText: 'Kelompok 1 dibuat.' })).toBeVisible();
	await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
	await expect(name).toHaveValue('Kelompok 2');
	await press(page, name, 'Enter');
	await expect(heading(page, 'Kelompok 2 (0)')).toBeVisible();
}

async function expectUnsentUntilTab(page: Page, student: SampleStudent) {
	const sent: string[] = [];
	page.on('request', (request) => {
		if (request.url().includes('/group-memberships/')) sent.push(request.method());
	});
	const choice = choiceOf(page, student);
	await press(page, choice, 'ArrowDown');
	await expect(choice).toHaveAccessibleDescription(UNSAVED);
	await page.keyboard.press('ArrowUp');
	await expect(page.getByText(UNSAVED)).toHaveCount(0);
	await page.keyboard.press('ArrowDown');
	await expectAccessible(page);
	expect(sent).toEqual([]);
	await page.keyboard.press('Tab');
	await expect.poll(() => sent).toEqual(['PUT']);
}

async function placeFour(page: Page, [first, second, third, fourth]: SampleStudent[]) {
	await expectUnsentUntilTab(page, first!);
	await expect(choiceOf(page, second!)).toBeFocused();
	await expect(heading(page, 'Belum punya kelompok (3)')).toBeVisible();
	await press(page, choiceOf(page, second!), 'ArrowDown', 'ArrowDown', 'Tab');
	await expect(heading(page, 'Kelompok 2 (1)')).toBeVisible();
	await press(page, choiceOf(page, third!), 'ArrowDown', 'Enter');
	await expect(heading(page, 'Kelompok 1 (2)')).toBeVisible();
	await expect(choiceOf(page, fourth!)).toBeFocused();
	await press(page, choiceOf(page, fourth!), 'ArrowDown', 'ArrowDown', 'Tab');
	await expect(heading(page, 'Kelompok 2 (2)')).toBeVisible();
	await expect(heading(page, 'Belum punya kelompok (0)')).toBeVisible();
}

test('two groups, four students, one move and a copy by keyboard alone', async ({ page }) => {
	const { section, students } = await openClass(page, 4);
	const source = await addAssignment(page, section, 'Esai Logika');
	const target = await addAssignment(page, section, 'Poster Logika');
	await page.goto(source.address);
	await expect(heading(page, 'Belum punya kelompok (4)')).toBeVisible();
	const region = page.getByRole('region', { name: 'Kelompok', exact: true });
	expect((await region.boundingBox())!.width).toBeLessThanOrEqual(LIST_WIDTH);
	const isCoarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
	await expect(page.getByText('Dengan keyboard')).toBeVisible({ visible: !isCoarse });
	await createTwoGroups(page);
	await placeFour(page, students);
	await press(page, choiceOf(page, students[0]!), 'ArrowDown', 'Enter');
	await expect(heading(page, 'Kelompok 2 (3)')).toBeVisible();
	await expect(choiceOf(page, students[2]!)).toBeFocused();
	await expectChoice(page, students[0]!, 'Kelompok 2');
	await page.reload();
	await expect(heading(page, 'Kelompok 2 (3)')).toBeVisible();
	await expectAccessible(page);
	await page.goto(target.address);
	await press(page, page.getByRole('button', { name: 'Salin dari tugas lain' }), 'Enter');
	const dialog = page.getByRole('dialog', { name: 'Salin kelompok dari tugas lain' });
	await expect(dialog.getByLabel('Tugas sumber')).toHaveValue(source.id);
	await expectAccessible(page);
	await press(page, dialog.getByRole('button', { name: 'Salin', exact: true }), 'Enter');
	const copied = page.getByText('Kelompok disalin');
	await expect(copied).toHaveText('Kelompok disalin: 2.');
	await expect(heading(page, 'Kelompok 1 (1)')).toBeVisible();
	await expect(heading(page, 'Kelompok 2 (3)')).toBeVisible();
	await expect(heading(page, 'Kelompok')).toBeFocused();
	await expect(page.getByRole('button', { name: 'Salin dari tugas lain' })).toHaveCount(0);
	await expectAccessible(page);
	const sql =
		"update enrollments set status = 'removed' where student_id = (select id from users where username = ?)";
	runSql(sql, [students[1]!.studentNumber]);
	await page.goto((await addAssignment(page, section, 'Peta Logika')).address);
	await page.getByRole('button', { name: 'Salin dari tugas lain' }).click();
	await dialog.getByRole('button', { name: 'Salin', exact: true }).click();
	await expect(copied).toHaveText(/^Kelompok disalin: 2\. Dilewati .*: 1 mahasiswa\.$/);
});

async function addGroup(page: Page, api: string, name: string): Promise<string> {
	const { group } = await post<{ group: { id: string } }>(page, `${api}/groups`, { name });
	return group.id;
}

async function place(page: Page, api: string, student: SampleStudent, groupId: string) {
	const listed = await page.request.get(`${api}/groups`);
	const { ungroupedStudents } = (await listed.json()) as {
		ungroupedStudents: { id: string; studentNumber: string }[];
	};
	const found = ungroupedStudents.find((other) => other.studentNumber === student.studentNumber);
	await post(page, `${api}/group-memberships/${found!.id}`, { groupId }, 'PUT');
}

function runSql(sql: string, params: string[]) {
	const target = { kind: 'local', persistTo: '.cloudflare/state-e2e' } as const;
	execFileSync('node_modules/.bin/cf', cfArguments(target, [{ sql, params }]), { stdio: 'pipe' });
}

function submitFor(groupId: string, student: SampleStudent) {
	const sql =
		'insert into submissions (id, assignment_id, group_id, submitted_by, submitted_at, revision) select ?, assignment_id, id, (select id from users where username = ?), 0, 1 from assignment_groups where id = ?';
	runSql(sql, [randomUUID(), student.studentNumber, groupId]);
}

async function submittedGroups(page: Page) {
	const { section, students } = await openClass(page, 2);
	const { address, api } = await addAssignment(page, section, 'Esai Logika');
	const first = await addGroup(page, api, 'Kelompok 1');
	await addGroup(page, api, 'Kelompok 2');
	await place(page, api, students[0]!, first);
	submitFor(first, students[0]!);
	await page.goto(address);
	await expect(heading(page, 'Kelompok 1 (1)')).toBeVisible();
	return { students };
}

test('a move out of or into a submitted group is explained first', async ({ page }) => {
	const { students } = await submittedGroups(page);
	const [member, other] = students;
	await expect(page.getByText('Sudah ada jawaban, kelompok ini')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Hapus Kelompok 1' })).toHaveCount(0);
	const dialog = page.getByRole('dialog', { name: `Keluarkan ${member!.name} dari Kelompok 1?` });
	await press(page, choiceOf(page, member!), 'ArrowUp', 'Tab');
	await expect(dialog).toContainText('Jawaban Kelompok 1 tetap milik Kelompok 1.');
	await expectAccessible(page);
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(choiceOf(page, member!)).toBeFocused();
	await expectChoice(page, member!, 'Kelompok 1');
	await press(page, choiceOf(page, member!), 'ArrowUp', 'Tab');
	await press(page, dialog.getByRole('button', { name: 'Keluarkan' }), 'Enter');
	await expect(heading(page, 'Belum punya kelompok (2)')).toBeVisible();
	await expect(heading(page, 'Kelompok 1 (0)')).toBeFocused();
	await pick(page, other!, 'Kelompok 1');
	const into = page.getByRole('dialog', { name: `Pindahkan ${other!.name} ke Kelompok 1?` });
	await into.getByRole('button', { name: 'Batal' }).click();
	await expectChoice(page, other!, 'Belum punya kelompok');
	await page.reload();
	await expect(heading(page, 'Belum punya kelompok (2)')).toBeVisible();
});

test('a group is renamed and deleted, and a failed change is said aloud', async ({ page }) => {
	const { students } = await submittedGroups(page);
	await press(page, page.getByRole('button', { name: 'Ubah nama Kelompok 2' }), 'Enter');
	const renaming = page.getByRole('dialog', { name: 'Ubah nama Kelompok 2' });
	const field = renaming.getByLabel('Nama kelompok');
	await expect(field).toHaveValue('Kelompok 2');
	await field.fill('Kelompok 1');
	await field.press('Enter');
	await expect(renaming.getByRole('alert')).toContainText('sudah dipakai kelompok lain');
	await expectAccessible(page);
	await field.fill('Kelompok Dua');
	await field.press('Enter');
	await expect(heading(page, 'Kelompok Dua (0)')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Ubah nama Kelompok Dua' })).toBeFocused();
	await press(page, page.getByRole('button', { name: 'Hapus Kelompok Dua' }), 'Enter');
	const deleting = page.getByRole('dialog', { name: 'Hapus Kelompok Dua?' });
	await expectAccessible(page);
	await press(page, deleting.getByRole('button', { name: 'Hapus' }), 'Enter');
	await expect(heading(page, 'Kelompok Dua (0)')).toHaveCount(0);
	await expect(heading(page, 'Kelompok 1 (1)')).toBeFocused();
	const name = page.getByLabel('Nama kelompok baru');
	await name.fill(' ');
	await name.press('Enter');
	await expect(name).toHaveAccessibleDescription('Isi nama kelompok.');
	await name.fill('Kelompok 3');
	await name.press('Enter');
	await expect(heading(page, 'Kelompok 3 (0)')).toBeVisible();
	await page.route('**/group-memberships/*', (route) => route.abort());
	await pick(page, students[1]!, 'Kelompok 3');
	await expect(page.getByText('tidak jadi dipindah. Tidak ada sambungan')).toBeVisible();
	await expectChoice(page, students[1]!, 'Belum punya kelompok');
});

test('a choice made while the one before is still saving is kept', async ({ page }) => {
	const { section, students } = await openClass(page, 2);
	const { address, api } = await addAssignment(page, section, 'Esai Logika');
	await addGroup(page, api, 'Kelompok 1');
	await page.goto(address);
	const gate = Promise.withResolvers<void>();
	await page.route('**/group-memberships/*', async (route) => {
		await gate.promise;
		await route.continue();
	});
	await press(page, choiceOf(page, students[0]!), 'ArrowDown', 'Tab');
	await expect(choiceOf(page, students[1]!)).toBeFocused();
	await page.keyboard.press('ArrowDown');
	gate.resolve();
	await expect(heading(page, 'Kelompok 1 (1)')).toBeVisible();
	await expectChoice(page, students[1]!, 'Kelompok 1');
	await page.keyboard.press('Tab');
	await expect(heading(page, 'Kelompok 1 (2)')).toBeVisible();
});

test('the groups fit the narrowest width', async ({ page }) => {
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: NARROW_HEIGHT });
	const { section, students } = await openClass(page, 1);
	const { address, api } = await addAssignment(page, section, 'Esai Logika');
	await place(page, api, students[0]!, await addGroup(page, api, LONG_NAME));
	await page.goto(address);
	await expect(heading(page, `${LONG_NAME} (1)`)).toBeVisible();
	const width = () => page.evaluate(() => document.documentElement.scrollWidth);
	expect(await width()).toBe(NARROWEST_WIDTH);
	await expectAccessible(page);
	await press(page, choiceOf(page, students[0]!), 'ArrowUp');
	await expect(page.getByText(UNSAVED)).toBeVisible();
	expect(await width()).toBe(NARROWEST_WIDTH);
	await page.keyboard.press('ArrowDown');
	await page.getByRole('button', { name: `Ubah nama ${LONG_NAME}` }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	expect(await width()).toBe(NARROWEST_WIDTH);
	await expectAccessible(page);
});
