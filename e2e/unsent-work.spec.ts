import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	signInAsNewLecturer,
	signInAsStudent
} from './classroom.ts';
import { closeHeader, openHeader } from './header.ts';

const DUE = '2090-01-05T23:59:59.999+07:00';
const TOO_MANY = 'Jawaban paling banyak berisi 3 file atau link. Hapus dulu yang tidak diperlukan.';

test.afterEach(clearCoursework);

type Student = { page: Page; studentNumber: string };

async function call<T>(page: Page, method: string, path: string, data?: object): Promise<T> {
	const origin = new URL(String(test.info().project.use.baseURL)).origin;
	const response = await page.request.fetch(path, { method, data, headers: { origin } });
	expect(response.ok(), `${method} ${path}`).toBe(true);
	return (await response.json()) as T;
}

async function openAssignment(page: Page, browser: Browser, kind: string, studentCount: number) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const base = `/api/sections/${section.id}/assignments`;
	const data = { title: 'Esai Logika', instructions: '', kind, dueAt: DUE, attachmentFileIds: [] };
	const { assignment } = await call<{ assignment: { id: string } }>(page, 'POST', base, data);
	const students: Student[] = [];
	for (let index = 0; index < studentCount; index += 1) {
		const student = await addSampleStudent(page, section.id);
		const context = await browser.newContext({ viewport: page.viewportSize() });
		const reader = await context.newPage();
		await signInAsStudent(reader, student);
		students.push({ page: reader, studentNumber: student.studentNumber });
	}
	const address = `/sections/${section.id}/assignments/${assignment.id}`;
	return { address, api: `${base}/${assignment.id}`, students };
}

async function groupTogether(page: Page, api: string, members: Student[]) {
	type Roster = { ungroupedStudents: { id: string; studentNumber: string }[] };
	const { group } = await call<{ group: { id: string } }>(page, 'POST', `${api}/groups`, {
		name: 'Kelompok 1'
	});
	const { ungroupedStudents } = await call<Roster>(page, 'GET', `${api}/groups`);
	for (const { studentNumber } of members) {
		const found = ungroupedStudents.find((student) => student.studentNumber === studentNumber);
		await call(page, 'PUT', `${api}/group-memberships/${found!.id}`, { groupId: group.id });
	}
}

const slot = (page: Page, number: number) =>
	page.getByRole('group', { name: `File ${number}`, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const tooMany = (page: Page) => page.getByRole('alert').locator('p').filter({ hasText: TOO_MANY });

async function upload(page: Page, name: string) {
	const chooser = page.waitForEvent('filechooser');
	await slot(page, 1).getByRole('button', { name: 'Pilih file' }).click();
	const buffer = Buffer.from(`%PDF-1.7\n${name}`);
	await (await chooser).setFiles({ name, mimeType: 'application/pdf', buffer });
	await expect(slot(page, 1).getByRole('button', { name: 'Ganti file' })).toBeVisible();
}

async function addLink(page: Page, number: number, code: string) {
	await button(page, 'Tambah link YouTube').click();
	const field = page.getByRole('textbox', { name: `Link YouTube ${number}`, exact: true });
	await field.fill(`https://youtu.be/${code}`);
}

async function pressEnglish(page: Page, answer: 'accept' | 'dismiss') {
	const controls = await openHeader(page);
	const warned = page.waitForEvent('dialog');
	const pressed = controls.getByRole('button', { name: 'English' }).click();
	const warning = await warned;
	expect(warning.type()).toBe('beforeunload');
	await warning[answer]();
	await pressed;
}

async function openWithUnsentFile(page: Page, browser: Browser) {
	const { address, students } = await openAssignment(page, browser, 'individual', 1);
	const reader = students[0]!.page;
	await reader.goto(address);
	await upload(reader, 'esai.pdf');
	return reader;
}

test('a cancelled language change leaves the whole page as it was', async ({ page, browser }) => {
	const reader = await openWithUnsentFile(page, browser);
	const html = reader.locator('html');
	await pressEnglish(reader, 'dismiss');
	await closeHeader(reader);
	await button(reader, 'Tambah file').click();
	await expect(slot(reader, 2).getByRole('button', { name: 'Pilih file' })).toBeVisible();
	await expect(html).toHaveAttribute('lang', 'id');
	await expect(slot(reader, 1)).toContainText('esai.pdf');
	await pressEnglish(reader, 'accept');
	await expect(html).toHaveAttribute('lang', 'en');
});

test('a cancelled language change stays cancelled at a later reload', async ({ page, browser }) => {
	const reader = await openWithUnsentFile(page, browser);
	await pressEnglish(reader, 'dismiss');
	await closeHeader(reader);
	await button(reader, 'Kumpulkan').click();
	await expect(heading(reader, 'Sudah dikumpulkan')).toBeVisible();
	await reader.reload();
	await expect(heading(reader, 'Sudah dikumpulkan')).toBeVisible();
	await expect(reader.locator('html')).toHaveAttribute('lang', 'id');
});

test('too many items after a refusal are explained at once', async ({ page, browser }) => {
	const { address, api, students } = await openAssignment(page, browser, 'group', 2);
	await groupTogether(page, api, students);
	const [first, mate] = students.map((student) => student.page) as [Page, Page];
	for (const reader of [first, mate]) await reader.goto(address);
	await upload(first, 'bagian.pdf');
	await addLink(first, 2, 'satu');
	await addLink(first, 3, 'dua');
	await addLink(mate, 2, 'tiga');
	await addLink(mate, 3, 'empat');
	await button(mate, 'Kumpulkan').click();
	await expect(heading(mate, 'Sudah dikumpulkan')).toBeVisible();

	await button(first, 'Kumpulkan').click();
	await expect(tooMany(first)).toBeVisible();
	await expect(heading(first, 'Jawaban kelompok')).toBeFocused();
	await expectAccessible(first);
	const formTitle = first.locator('legend', { hasText: 'Ganti jawaban' });
	await button(first, 'Hapus Link YouTube 1').click();
	await expect(tooMany(first)).toBeVisible();
	await expect(formTitle).toBeFocused();
	await button(first, 'Hapus Link YouTube 1').click();
	await expect(tooMany(first)).toHaveCount(0);
	await expect(formTitle).toBeFocused();
	await button(first, 'Kumpulkan').click();
	await expect(heading(first, 'Sudah dikumpulkan')).toBeVisible();
	await expect(first.getByRole('link', { name: 'Unduh bagian.pdf' })).toBeVisible();
	await expect(first.getByRole('link', { name: 'https://youtu.be/satu' })).toBeVisible();
	await expect(first.getByRole('link', { name: 'https://youtu.be/dua' })).toBeVisible();
});
