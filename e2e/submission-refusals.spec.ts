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
import { openHeader, useLanguage } from './header.ts';

const DUE = '2090-01-05T23:59:59.999+07:00';
const LINK = 'https://youtu.be/abc123';
const OTHER_LINK = 'https://youtu.be/lain';
const GROUP = 'Kelompok 1';
const NARROWEST = { width: 320, height: 640 };
const ASSIGNMENT_API = '**/api/sections/*/assignments/*';
const INDONESIAN = {
	language: 'Bahasa Indonesia',
	replace: 'Ganti jawaban',
	addLink: 'Tambah link YouTube',
	link: 'Link YouTube',
	send: 'Kumpulkan',
	submitted: 'Sudah dikumpulkan',
	section: 'Jawaban kelompok'
} as const;
const ENGLISH = {
	language: 'English',
	replace: 'Replace submission',
	addLink: 'Add YouTube link',
	link: 'YouTube link',
	send: 'Submit',
	submitted: 'Submitted',
	section: 'Group submission'
} as const;
const UNSENT = 'Jawaban Anda tidak terkirim.';
const KEPT = 'Perubahan Anda tidak terkirim. Jawaban yang sudah dikumpulkan tetap berlaku.';
const LOCKED = 'Deadline sudah lewat dan jawaban ini tepat waktu, jadi tidak bisa diganti lagi.';
const REFUSALS = [
	{
		title: 'a replacement of closed work',
		texts: INDONESIAN,
		change: 'close',
		hasSeenAnswer: true,
		message: `${KEPT} Tugas ini sudah ditutup, jadi jawabannya tidak bisa diganti lagi.`
	},
	{
		title: 'a first send of closed work',
		texts: INDONESIAN,
		change: 'close',
		hasSeenAnswer: false,
		message: `${UNSENT} Tugas ini sudah ditutup dan belum ada jawaban yang terkirim.`
	},
	{
		title: 'a replacement of locked work',
		texts: ENGLISH,
		change: 'lock',
		hasSeenAnswer: true,
		message:
			'Your changes were not submitted. The work already submitted still stands. The deadline has passed and this submission was on time, so it can no longer be replaced.'
	},
	{
		title: 'a first send of locked work',
		texts: INDONESIAN,
		change: 'lock',
		hasSeenAnswer: false,
		message: `${UNSENT} ${LOCKED}`
	},
	{
		title: 'a send by a student taken out of the group',
		texts: INDONESIAN,
		change: 'ungroup',
		hasSeenAnswer: false,
		message: `${UNSENT} Anda belum punya kelompok untuk tugas ini, jadi belum bisa mengumpulkan. Hubungi dosen Anda, lalu muat ulang halaman ini setelah kelompoknya diatur.`
	}
] as const;

test.afterEach(clearCoursework);

type Texts = typeof INDONESIAN | typeof ENGLISH;
type Reader = { page: Page; student: SampleStudent };
type Roster = {
	groups: { members: { id: string; studentNumber: string }[] }[];
	ungroupedStudents: { id: string; studentNumber: string }[];
};

async function call<T>(page: Page, method: string, path: string, data?: object): Promise<T> {
	const origin = new URL(String(test.info().project.use.baseURL)).origin;
	const response = await page.request.fetch(path, { method, data, headers: { origin } });
	expect(response.ok(), `${method} ${path}`).toBe(true);
	return (response.status() === 204 ? undefined : await response.json()) as T;
}

async function openAssignment(page: Page, browser: Browser, studentCount: number) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const base = `/api/sections/${section.id}/assignments`;
	const data = { title: 'Esai Logika', instructions: '', dueAt: DUE, attachmentFileIds: [] };
	const made = { ...data, kind: 'group' };
	const { assignment } = await call<{ assignment: { id: string } }>(page, 'POST', base, made);
	const readers: Reader[] = [];
	for (let index = 0; index < studentCount; index += 1) {
		const student = await addSampleStudent(page, section.id);
		const context = await browser.newContext({ viewport: page.viewportSize() });
		const reader = await context.newPage();
		await signInAsStudent(reader, student);
		readers.push({ page: reader, student });
	}
	const address = `/sections/${section.id}/assignments/${assignment.id}`;
	return { address, api: `${base}/${assignment.id}`, readers };
}

async function membershipOf(page: Page, api: string, { student }: Reader) {
	const { groups, ungroupedStudents } = await call<Roster>(page, 'GET', `${api}/groups`);
	const everyone = [...ungroupedStudents, ...groups.flatMap(({ members }) => members)];
	const found = everyone.find(({ studentNumber }) => studentNumber === student.studentNumber);
	return `${api}/group-memberships/${found!.id}`;
}

async function addGroup(page: Page, api: string, name: string, members: Reader[]) {
	const { group } = await call<{ group: { id: string } }>(page, 'POST', `${api}/groups`, { name });
	for (const member of members) {
		const path = await membershipOf(page, api, member);
		await call(page, 'PUT', path, { groupId: group.id });
	}
	return group.id;
}

const slot = (page: Page, number: number) =>
	page.getByRole('group', { name: `File ${number}`, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const linkField = (page: Page, number: number) =>
	page.getByRole('textbox', { name: `Link YouTube ${number}`, exact: true });
const notice = (page: Page, text: string) =>
	page.getByRole('alert').filter({ hasText: text }).locator('p');
const widthOf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

async function upload(page: Page, number: number, name: string) {
	const chooser = page.waitForEvent('filechooser');
	await slot(page, number).getByRole('button', { name: 'Pilih file' }).click();
	const buffer = Buffer.from(`%PDF-1.7\n${name}`);
	await (await chooser).setFiles({ name, mimeType: 'application/pdf', buffer });
	await expect(slot(page, number).getByRole('button', { name: 'Ganti file' })).toBeVisible();
}

async function addLink(page: Page, number: number, url: string, texts: Texts = INDONESIAN) {
	await button(page, texts.addLink).click();
	await page.getByRole('textbox', { name: `${texts.link} ${number}`, exact: true }).fill(url);
}

async function sendLink(page: Page, url: string, texts: Texts = INDONESIAN) {
	await addLink(page, 2, url, texts);
	await button(page, texts.send).click();
	await expect(heading(page, texts.submitted)).toBeVisible();
}

async function expectSeen(page: Page, message: string, section: string) {
	const box = page.getByRole('alert').locator('p').filter({ hasText: message });
	await expect(box).toHaveText(message);
	await expect(box).toBeInViewport({ ratio: 1 });
	await expect(heading(page, section)).toBeFocused();
	await expect(heading(page, section)).toBeInViewport({ ratio: 1 });
}

test('a refused send is seen, and the new file and link are kept', async ({ page, browser }) => {
	const { address, api, readers } = await openAssignment(page, browser, 2);
	const [first, second] = readers.map((reader) => reader.page) as [Page, Page];
	await first.goto(address);
	await expect(first.getByText(/Anda belum punya kelompok/)).toBeVisible();
	await expect(button(first, 'Kumpulkan')).toHaveCount(0);
	await expectAccessible(first);
	await addGroup(page, api, GROUP, readers);
	for (const reader of [first, second]) await reader.goto(address);
	for (const { student } of readers) {
		await expect(first.getByText(student.name).first()).toBeVisible();
	}
	await upload(first, 1, 'bagian.pdf');
	await addLink(first, 2, LINK);
	await sendLink(second, OTHER_LINK);
	const gate = Promise.withResolvers<void>();
	await first.route(ASSIGNMENT_API, async (route) => {
		await gate.promise;
		await route.abort('connectionfailed');
	});

	const reread = first.waitForRequest(ASSIGNMENT_API);
	await button(first, 'Kumpulkan').click();
	const box = notice(first, 'Belum terkirim');
	await expect(box).toBeInViewport({ ratio: 1 });
	await expect(box).toContainText(`diganti oleh ${readers[1]!.student.name}`);
	await expect(heading(first, 'Jawaban kelompok')).toBeFocused();
	await expect(heading(first, 'Jawaban kelompok')).toBeInViewport({ ratio: 1 });
	await reread;
	await expect(first.getByText('Memuat…')).toHaveCount(0);
	const failed = first.waitForEvent('requestfailed');
	gate.resolve();
	await failed;
	await expect(first.getByRole('definition').filter({ hasText: 'Dibuka' })).toBeVisible();
	await expect(linkField(first, 1)).toHaveValue(OTHER_LINK);
	await expect(slot(first, 2)).toContainText('bagian.pdf');
	await expect(linkField(first, 3)).toHaveValue(LINK);
	await expectAccessible(first);
	await first.setViewportSize(NARROWEST);
	expect(await widthOf(first)).toBe(NARROWEST.width);
	await button(first, 'Kumpulkan').click();
	await expect(heading(first, 'Sudah dikumpulkan')).toBeFocused();
	await expect(first.getByText('Belum terkirim')).toHaveCount(0);
	await second.reload();
	await expect(second.getByRole('link', { name: 'Unduh bagian.pdf' })).toBeVisible();
	await expect(second.getByRole('link', { name: LINK })).toBeVisible();
	await expect(second.getByRole('link', { name: OTHER_LINK })).toBeVisible();
});

for (const hasAnswer of [true, false]) {
	const group = hasAnswer ? 'a group with work' : 'an empty group';
	test(`a member moved to ${group} is told so`, async ({ page, browser }) => {
		const { address, api, readers } = await openAssignment(page, browser, 3);
		const [mover, mate, other] = readers as [Reader, Reader, Reader];
		await addGroup(page, api, 'Alfa', [mover, mate]);
		const beta = await addGroup(page, api, 'Beta', [other]);
		await mate.page.goto(address);
		await sendLink(mate.page, OTHER_LINK);
		await other.page.goto(address);
		if (hasAnswer) await sendLink(other.page, LINK);
		await mover.page.goto(address);
		await button(mover.page, 'Ganti jawaban').click();
		await button(mover.page, 'Tambah file').click();
		await upload(mover.page, 2, 'pindah.pdf');
		await call(page, 'PUT', await membershipOf(page, api, mover), { groupId: beta });
		await button(mover.page, 'Kumpulkan').click();
		const parts = [
			'Belum terkirim, karena Anda sekarang di Beta.',
			hasAnswer ? 'Jawaban di bawah ini milik Beta.' : '',
			'File atau link baru Anda masih ada di isian. Kalau Anda menekan Kumpulkan, isinya dikirim untuk Beta.'
		];
		await expectSeen(mover.page, parts.filter(Boolean).join(' '), 'Jawaban kelompok');
		await expect(mover.page.getByRole('group', { name: /^File \d$/ })).toContainText('pindah.pdf');
		await button(mover.page, 'Kumpulkan').click();
		await expect(heading(mover.page, 'Sudah dikumpulkan')).toBeFocused();
		await other.page.reload();
		await expect(other.page.getByRole('link', { name: 'Unduh pindah.pdf' })).toBeVisible();
	});
}

for (const { title, texts, change, hasSeenAnswer, message } of REFUSALS) {
	test(`${title} is refused in words that fit`, async ({ page, browser }) => {
		const { address, api, readers } = await openAssignment(page, browser, 2);
		const [reader, mate] = readers as [Reader, Reader];
		await addGroup(page, api, GROUP, readers);
		await reader.page.goto(address);
		await useLanguage(reader.page, texts.language);
		if (hasSeenAnswer) {
			await sendLink(reader.page, OTHER_LINK, texts);
			await button(reader.page, texts.replace).click();
			await reader.page.getByRole('textbox', { name: `${texts.link} 1` }).fill(LINK);
		} else {
			await addLink(reader.page, 2, LINK, texts);
			if (change === 'lock') {
				await mate.page.goto(address);
				await sendLink(mate.page, OTHER_LINK);
			}
		}
		const due = reader.page.locator('dd time').first();
		const before = await due.getAttribute('datetime');
		const dueAt = new Date().toISOString();
		if (change === 'close') await call(page, 'PATCH', api, { isClosed: true });
		if (change === 'lock') await call(page, 'PATCH', api, { dueAt });
		if (change === 'ungroup') {
			await call(page, 'DELETE', await membershipOf(page, api, reader));
		}
		await button(reader.page, texts.send).click();
		await expectSeen(reader.page, message, texts.section);
		const closed = reader.page.getByRole('definition').filter({ hasText: 'Ditutup' });
		await expect(closed).toHaveCount(change === 'close' ? 1 : 0);
		await expect(due).toHaveAttribute('datetime', change === 'lock' ? dueAt : before!);
		await expect(button(reader.page, texts.send)).toHaveCount(0);
		await expectAccessible(reader.page);
	});
}

test('signing out or an ended session is never held back', async ({ page, browser }) => {
	const { address, api, readers } = await openAssignment(page, browser, 2);
	await addGroup(page, api, GROUP, readers);
	const [first, second] = readers.map((reader) => reader.page) as [Page, Page];
	for (const reader of [first, second]) {
		await reader.goto(address);
		await upload(reader, 1, 'esai.pdf');
	}
	await (await openHeader(first)).getByRole('button', { name: 'Keluar' }).click();
	await expect(first).toHaveURL(/\/login$/);
	await expect(first.getByRole('dialog')).toHaveCount(0);
	await call(page, 'PATCH', api, { isClosed: true });
	const error = { code: 'unauthenticated', message: 'Ended', status: 401, fields: [] };
	await second.route(ASSIGNMENT_API, (route) => route.fulfill({ status: 401, json: { error } }));
	await button(second, 'Kumpulkan').click();
	await expect(second).toHaveURL(/\/login$/);
	await expect(second.getByRole('dialog')).toHaveCount(0);
});
