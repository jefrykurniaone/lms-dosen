import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	saveSampleScheme,
	signInAsNewLecturer,
	signInAsStudent
} from './classroom.ts';
import { useLanguage } from './header.ts';

const NARROWEST = { width: 320, height: 640 };
const FINAL_EXAM = 'Ujian akhir';
const ASSESSMENTS = [
	{ component: 'Tugas', name: 'Esai', value: 8200, hasRubric: true },
	{ component: 'Tugas', name: 'Makalah', value: 8500, hasRubric: false },
	{ component: 'Kuis', name: 'Kuis 1', value: 7800, hasRubric: false },
	{ component: 'Kuis', name: 'Kuis 2', value: 9000, hasRubric: false },
	{ component: 'Keaktifan', name: 'Diskusi', value: 8800, hasRubric: false },
	{ component: 'UTS', name: 'Ujian tengah', value: 7400, hasRubric: false },
	{ component: 'UAS', name: FINAL_EXAM, value: 7900, hasRubric: false }
];
const CRITERION = 'Sistematis, menyelesaikan masalah, dapat diimplementasikan, dan inovatif.';

test.afterEach(clearCoursework);

async function call<T>(page: Page, method: string, path: string, data?: object): Promise<T> {
	const { origin } = new URL(String(test.info().project.use.baseURL));
	const response = await page.request.fetch(path, { method, data, headers: { origin } });
	expect(response.ok(), `${method} ${path}`).toBe(true);
	return (await response.json()) as T;
}

async function scoreStudent(page: Page, sectionId: string): Promise<string> {
	const base = `/api/sections/${sectionId}`;
	const components = await saveSampleScheme(page, sectionId);
	const { students } = await call<{ students: { id: string }[] }>(page, 'GET', `${base}/scores`);
	let lastId = '';
	for (const { component, name, value, hasRubric } of ASSESSMENTS) {
		const componentId = components.find((other) => other.name === component)!.id;
		const data = { componentId, name, hasRubric, assignmentId: null };
		const path = `${base}/assessments`;
		const made = await call<{ assessment: { id: string } }>(page, 'POST', path, data);
		lastId = made.assessment.id;
		const cell = `${path}/${lastId}/scores/${students[0]!.id}`;
		await call(page, 'PUT', cell, { value, groupId: null });
		if (name !== FINAL_EXAM) await call(page, 'PATCH', `${path}/${lastId}`, { isPublished: true });
	}
	return `${base}/assessments/${lastId}`;
}

async function expectFits(page: Page): Promise<void> {
	const width = page.viewportSize()?.width;
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

test('a student sees published scores, and that the rest is not published', async ({
	page,
	browser
}) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const student = await addSampleStudent(page, section.id);
	const finalExam = await scoreStudent(page, section.id);
	const context = await browser.newContext({ viewport: page.viewportSize() });
	const reader = await context.newPage();
	await signInAsStudent(reader, student);
	await reader.goto(`/sections/${section.id}/scores`);

	const row = (name: string) => reader.getByRole('row', { name });
	await expect(row('Tugas 25% 83,5')).toBeVisible();
	await expect(row('Esai 82')).toBeVisible();
	await expect(row(CRITERION)).toContainText('Sangat baik');
	await expect(row('UAS 30% Belum terbit')).toBeVisible();
	await expect(row('Ujian tengah')).toHaveCount(0);
	await expect(reader.getByText('Terkumpul 57,08 dari 70 poin')).toBeVisible();
	await expect(reader.getByText('Belum lengkap', { exact: true })).toBeVisible();
	await expectAccessible(reader);
	await useLanguage(reader, 'English');
	await expect(row('UAS 30% Not published yet')).toBeVisible();
	await expect(reader.getByText('Collected 57.08 of 70 points')).toBeVisible();
	await expectFits(reader);
	await reader.setViewportSize(NARROWEST);
	await expectFits(reader);

	await call(page, 'PATCH', finalExam, { isPublished: true });
	await reader.reload();
	await expect(row('UAS 30% 79')).toBeVisible();
	await expect(reader.getByText('80.78', { exact: true })).toBeVisible();
	await expect(reader.getByText('Letter grade A', { exact: true })).toBeVisible();
	await expectAccessible(reader);
	await context.close();
});
