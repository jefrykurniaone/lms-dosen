import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	saveSampleScheme,
	signInAsNewLecturer,
	signInAsStudent
} from './classroom.ts';
import {
	callApi,
	createAssessment,
	createGradedSection,
	createGroupAssessment,
	readScores,
	type GradedSection
} from './grading.ts';

const TITLE = 'Esai Logika';
const LINK = 'https://youtu.be/abc123';
const DUE = '2090-01-05T23:59:59.999+07:00';
const STUDENT_COUNT = 25;
const TWENTIETH = 19;
const FILE_ADDRESS = /\/api\/sections\/[^/]+\/files\/[^/?]+$/;
const NARROWEST = { width: 320, height: 640 };
const CHANGED = 'Diganti setelah dinilai';

test.afterEach(clearCoursework);

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const rows = (page: Page) => page.getByRole('region', { name: 'Pengumpulan' }).getByRole('article');
const scoreField = (page: Page) => page.getByRole('textbox', { name: /^Nilai .+: / });
const backLink = (page: Page) => page.getByRole('link', { name: 'Kembali ke daftar pengumpulan' });
const sheets = (page: Page) => page.getByRole('region', { name: 'Isi PDF' }).getByRole('listitem');

function fieldOf(page: Page, assessment: string, owner: string) {
	return page.getByRole('textbox', { name: `Nilai ${assessment}: ${owner}`, exact: true });
}

async function createAssignment(page: Page, sectionId: string, title = TITLE): Promise<string> {
	const data = { title, instructions: '', kind: 'individual', dueAt: DUE, attachmentFileIds: [] };
	const path = `sections/${sectionId}/assignments`;
	return (await callApi<{ assignment: { id: string } }>(page, 'POST', path, data)).assignment.id;
}

async function openClass(page: Page) {
	await signInAsNewLecturer(page);
	const graded = await createGradedSection(page, STUDENT_COUNT, []);
	const { section } = graded;
	const assignmentId = await createAssignment(page, section.id);
	const wanted = { component: 'Tugas', name: TITLE, hasRubric: true, assignmentId };
	const assessment = await createAssessment(page, graded, wanted);
	const list = `/sections/${section.id}/assignments/${assignmentId}`;
	return { graded, assessment, list };
}

async function expectReading(page: Page, name: string) {
	await expect(fieldOf(page, TITLE, name)).toBeVisible();
}

async function enter(page: Page, value: string) {
	await scoreField(page).fill(value);
	await scoreField(page).press('Enter');
	await expect(scoreField(page)).toBeFocused();
	await expect(page.getByRole('status').filter({ hasText: 'tersimpan.' })).toBeVisible();
}

async function nextByKeyboard(page: Page, name: string) {
	await page.keyboard.press('Tab');
	await page.keyboard.press('Tab');
	await expect(button(page, 'Berikutnya')).toBeFocused();
	await page.keyboard.press('Enter');
	await expectReading(page, name);
	await expect(scoreField(page)).toBeFocused();
}

async function expectReturnedTo(page: Page, index: number, address: string) {
	await expect(page).toHaveURL(address);
	await expect(rows(page).nth(index)).toBeFocused();
	await expect(rows(page).nth(index)).toBeInViewport();
}

async function expectStopsOnFailure(page: Page, name: string) {
	await page.route('**/scores/*', (route) => route.abort('connectionfailed'));
	await scoreField(page).fill('66');
	await button(page, 'Berikutnya').click();
	await expect(page.getByText('Gagal disimpan', { exact: true })).toBeVisible();
	await expectReading(page, name);
	await page.unroute('**/scores/*');
	await button(page, `Coba lagi: Nilai ${TITLE}: ${name}`).click();
	await expect(page.getByText('Gagal disimpan', { exact: true })).toHaveCount(0);

	await scoreField(page).fill('101');
	await button(page, 'Berikutnya').click();
	await expect(page.getByText('Nilai paling tinggi 100.')).toBeVisible();
	await expectReading(page, name);
	await scoreField(page).press('Escape');
}

async function expectGroupScored(page: Page, graded: GradedSection) {
	const { section, students } = graded;
	const wanted = { component: 'Kuis', name: 'Proyek' };
	const members = [students.slice(0, 2)];
	const made = await createGroupAssessment(page, graded, wanted, members);
	const [group] = made.groups;
	const base = `/sections/${section.id}/assignments/${made.assignmentId}`;
	await page.goto(`${base}/reading/${group!.id}`);
	await expect(page.getByText(`Anggota: ${students[0]!.name}`)).toBeVisible();
	await fieldOf(page, wanted.name, group!.name).fill('75');
	await fieldOf(page, wanted.name, group!.name).press('Enter');
	await expect
		.poll(async () => (await readScores(page, section.id)).groupScores[made.assessment.id])
		.toEqual({ [group!.id]: 7500 });
}

async function expectUnlinkedExplained(page: Page, { section, students }: GradedSection) {
	const assignmentId = await createAssignment(page, section.id, 'Catatan lapangan');
	const base = `/sections/${section.id}/assignments/${assignmentId}`;
	await page.goto(`${base}/reading/${students[0]!.id}`);
	await expect(page.getByText(/Tugas ini belum masuk ke Nilai/)).toBeVisible();
	await expect(scoreField(page)).toHaveCount(0);
	await page.getByRole('link', { name: 'Buka halaman tugas' }).click();
	await expect(page).toHaveURL(base);
}

test('the lecturer scores from the twentieth row and returns to the last row read', async ({
	page
}) => {
	const { graded, assessment, list } = await openClass(page);
	const students = graded.students.slice(TWENTIETH);
	const [first, second, third, fourth] = students.map(({ name }) => name);
	await page.goto(`${list}?status=missing`);
	await expect(rows(page)).toHaveCount(STUDENT_COUNT);
	await rows(page)
		.nth(TWENTIETH)
		.getByRole('link', { name: /^Baca dan nilai/ })
		.click();

	await expectReading(page, first!);
	await enter(page, '80');
	await expect(page.getByText('Sistematis, menyelesaikan masalah', { exact: false })).toBeVisible();
	await expectAccessible(page);
	await nextByKeyboard(page, second!);
	await enter(page, '85');
	await nextByKeyboard(page, third!);
	await enter(page, '90');
	await backLink(page).click();
	const returned = `${list}?status=missing#owner-${students[2]!.id}`;
	await expectReturnedTo(page, TWENTIETH + 2, returned);

	await rows(page)
		.nth(TWENTIETH + 2)
		.getByRole('link', { name: /^Baca dan nilai/ })
		.click();
	await button(page, 'Berikutnya').click();
	await expectReading(page, fourth!);
	await expectStopsOnFailure(page, fourth!);
	await page.goBack();
	const back = `${list}?status=missing#owner-${students[3]!.id}`;
	await expectReturnedTo(page, TWENTIETH + 3, back);

	const { scores } = await readScores(page, graded.section.id);
	const saved = students.slice(0, 4).map(({ id }) => scores[assessment.id]?.[id]);
	expect(saved).toEqual([8000, 8500, 9000, 6600]);
	await expectGroupScored(page, graded);
	await expectUnlinkedExplained(page, graded);
});

async function uploadPdf(page: Page, sectionId: string): Promise<string> {
	const { origin } = new URL(String(test.info().project.use.baseURL));
	const response = await page.request.post(`/api/sections/${sectionId}/files?name=esai.pdf`, {
		data: readFileSync('e2e/fixtures/three-pages.pdf'),
		headers: { origin, 'content-type': 'application/octet-stream' }
	});
	return ((await response.json()) as { file: { id: string } }).file.id;
}

async function handIn(page: Page, api: string, revision: number | null, links: string[] = []) {
	const sectionId = api.split('/')[1]!;
	const fileId = await uploadPdf(page, sectionId);
	const items = [{ fileId }, ...links.map((url) => ({ url }))];
	const data = { revision, items };
	type Sent = { submission: { revision: number } };
	return (await callApi<Sent>(page, 'PUT', `${api}/submissions/mine`, data)).submission.revision;
}

async function openAnswers(page: Page, browser: Browser) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const components = await saveSampleScheme(page, section.id);
	const assignmentId = await createAssignment(page, section.id);
	const wanted = { component: 'Tugas', name: TITLE, assignmentId };
	const assessment = await createAssessment(page, { section, components }, wanted);
	const samples = [
		await addSampleStudent(page, section.id),
		await addSampleStudent(page, section.id)
	].sort((one, other) => one.studentNumber.localeCompare(other.studentNumber));
	const api = `sections/${section.id}/assignments/${assignmentId}`;
	const readers: { page: Page; revision: number }[] = [];
	for (const sample of samples) {
		const context = await browser.newContext({ viewport: page.viewportSize() });
		const reader = await context.newPage();
		await signInAsStudent(reader, sample);
		readers.push({ page: reader, revision: await handIn(reader, api, null) });
	}
	const { students } = await readScores(page, section.id);
	const reading = `/sections/${section.id}/assignments/${assignmentId}/reading`;
	const score = `sections/${section.id}/assessments/${assessment.id}/scores/${students[0]!.id}`;
	return { api, reading, score, students, readers };
}

async function expectPreviousLoadStopped(page: Page, address: string, next: string) {
	const gate = Promise.withResolvers<void>();
	await page.route(FILE_ADDRESS, async (route) => {
		await gate.promise;
		await route.continue();
	});
	const asked = page.waitForRequest(FILE_ADDRESS);
	await page.goto(address);
	const held = await asked;
	const stopped = page.waitForEvent('requestfailed', (request) => request === held);
	await button(page, 'Berikutnya').click();
	await stopped;
	await expectReading(page, next);
	gate.resolve();
	await expect(sheets(page)).toHaveCount(3);
}

async function expectBarStaysWhileReading(page: Page) {
	await sheets(page).nth(2).scrollIntoViewIfNeeded();
	await expect(scoreField(page)).toBeInViewport();
	await button(page, 'Perbesar').click();
	await expect(page.getByRole('status').filter({ hasText: '125%' })).toBeVisible();
}

test('one PDF loads at a time, a replaced answer is marked, and students see nothing', async ({
	page,
	browser
}) => {
	const { api, reading, score, students, readers } = await openAnswers(page, browser);
	const [first, second] = students;
	await callApi(page, 'PUT', score, { value: 7000, groupId: null });
	await handIn(readers[0]!.page, api, readers[0]!.revision, [LINK]);
	await expectPreviousLoadStopped(page, `${reading}/${first!.id}`, second!.name);
	await expect.poll(() => page.workers().length).toBe(1);

	await button(page, 'Sebelumnya').click();
	await expectReading(page, first!.name);
	await expect(page.getByText(CHANGED)).toBeVisible();
	await expect(sheets(page)).toHaveCount(3);
	const loads: string[] = [];
	page.on('request', (request) => {
		if (FILE_ADDRESS.test(request.url())) loads.push(request.url());
	});
	await scoreField(page).press('Enter');
	await expect(page.getByText(CHANGED)).toHaveCount(0);
	await expect(scoreField(page)).toBeFocused();
	await expect(scoreField(page)).toHaveValue('70');
	expect(loads).toEqual([]);
	await expectBarStaysWhileReading(page);
	await button(page, LINK).click();
	await expect(page.getByRole('link', { name: LINK })).toHaveAttribute('target', '_blank');
	await page.setViewportSize(NARROWEST);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(NARROWEST.width);
	await expectAccessible(page);

	const intruder = readers[1]!.page;
	const asked: string[] = [];
	intruder.on('request', (request) => asked.push(new URL(request.url()).pathname));
	await intruder.goto(`${reading}/${first!.id}`);
	await expect(intruder.getByText('Halaman ini hanya untuk dosen.')).toBeVisible();
	await expect(intruder.getByRole('textbox')).toHaveCount(0);
	await expect(intruder.getByText(first!.name)).toHaveCount(0);
	expect(asked.filter((path) => /\/(submissions|scores|files)/.test(path))).toEqual([]);
});
