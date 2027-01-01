import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import { clearCoursework, signInAsNewLecturer } from './classroom.ts';
import {
	callApi,
	createGradedSection,
	createGroupAssessment,
	readScores,
	type GradedStudent
} from './grading.ts';

const CLASS_SIZE = 40;
const MAXIMUM_TABS = 60;
const TABLET = { width: 820, height: 1100 };
const SAVING = 'Menyimpan…';
const NOT_SAVED = 'Gagal disimpan';
const EXAMPLE = [
	{ component: 'Tugas', name: 'Esai', hasRubric: true, value: 8200 },
	{ component: 'Tugas', name: 'Video', value: 8500 },
	{ component: 'Kuis', name: 'Kuis 1', value: 7800 },
	{ component: 'Kuis', name: 'Kuis 2', value: 9000 },
	{ component: 'Keaktifan', name: 'Diskusi', value: 8800 },
	{ component: 'UTS', name: 'UTS', value: 7400 },
	{ component: 'UAS', name: 'UAS' }
];

test.afterEach(clearCoursework);

const cell = (page: Page, assessment: string, { name }: GradedStudent) =>
	page.getByRole('textbox', { name: `${assessment}: ${name}`, exact: true });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Rincian nilai' });
const describedBy = (page: Page, text: string) =>
	page.getByRole('main').getByText(text, { exact: true });

async function expectFits(page: Page) {
	const width = page.viewportSize()?.width;
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

async function tabTo(page: Page, target: Locator) {
	await expect(target).toBeVisible();
	for (let presses = 0; presses < MAXIMUM_TABS; presses += 1) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press('Tab');
	}
	throw new Error(`Tab never reached ${String(target)}`);
}

async function chooseOnPhone(page: Page, assessment: string) {
	const choice = page.getByLabel('Penilaian yang diisi');
	if (await choice.isVisible()) await choice.selectOption(assessment);
}

async function expectReloadAnnounced(page: Page, input: Locator) {
	const reload = page.getByRole('button', { name: 'Muat ulang', exact: true });
	const reloaded = describedBy(page, 'Nilai sudah dimuat ulang.');
	const scoresAddress = '**/api/sections/*/scores';
	await reload.press('Enter');
	await expect(reloaded).toBeVisible();

	const held = Promise.withResolvers<void>();
	await page.route(scoresAddress, async (route) => {
		await held.promise;
		await route.abort();
	});
	await reload.press('Enter');
	await expect(reloaded).toHaveCount(0);
	held.resolve();
	await expect(describedBy(page, 'Nilai gagal dimuat.')).toBeVisible();
	await expect(reloaded).toHaveCount(0);

	await page.unroute(scoresAddress);
	await reload.press('Enter');
	await expect(reloaded).toBeVisible();
	await input.fill('60');
	await input.press('Enter');
	await expect(page.getByText('Kuis 1: 60 tersimpan.')).toBeVisible();
	await expect(reloaded).toHaveCount(0);
}

test('forty scores are typed with the keyboard only', async ({ page }) => {
	await signInAsNewLecturer(page);
	const { section, assessments, students } = await createGradedSection(page, CLASS_SIZE, [
		{ component: 'Kuis', name: 'Kuis 1' }
	]);
	await page.goto(`/sections/${section.id}/scores`);
	const [first, second] = students as [GradedStudent, GradedStudent];
	await tabTo(page, cell(page, 'Kuis 1', first));
	for (const [index, student] of students.entries()) {
		await expect(cell(page, 'Kuis 1', student)).toBeFocused();
		await page.keyboard.type(`${index + 50},5`);
		await page.keyboard.press('Enter');
	}
	await expect(page.getByText('Mahasiswa Contoh 040, Kuis 1: 89,5 tersimpan.')).toBeVisible();
	await expect(page.getByText(SAVING)).toHaveCount(0);

	await page.reload();
	await expect(cell(page, 'Kuis 1', first)).toHaveValue('50,5');
	const shown = await page
		.getByRole('textbox', { name: /^Kuis 1: / })
		.evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
	expect(shown).toEqual(students.map((_, index) => `${index + 50},5`));

	await tabTo(page, cell(page, 'Kuis 1', first));
	await page.keyboard.press('ArrowDown');
	await page.keyboard.type('101');
	await page.keyboard.press('Enter');
	await expect(cell(page, 'Kuis 1', second)).toBeFocused();
	await expect(describedBy(page, 'Nilai paling tinggi 100.')).toBeVisible();
	await expectAccessible(page);
	await page.keyboard.press('Escape');
	await expect(cell(page, 'Kuis 1', second)).toHaveValue('51,5');
	await page.keyboard.press('ArrowUp');
	await expect(cell(page, 'Kuis 1', first)).toBeFocused();
	await page.screenshot({ fullPage: true });
	await expect(cell(page, 'Kuis 1', first)).toBeFocused();
	const { scores } = await readScores(page, section.id);
	expect(scores[assessments[0]!.id]?.[second.id]).toBe(5150);
	await expectReloadAnnounced(page, cell(page, 'Kuis 1', first));
});

test('one number reaches the group, except a member with a score of their own', async ({
	page
}) => {
	await signInAsNewLecturer(page);
	const graded = await createGradedSection(page, 4, []);
	const [ada, bima, citra, dewi] = graded.students as [
		GradedStudent,
		GradedStudent,
		GradedStudent,
		GradedStudent
	];
	const wanted = { component: 'Tugas', name: 'Esai', hasRubric: true };
	const made = await createGroupAssessment(page, graded, wanted, [[ada, bima, citra], []]);
	const [alfa, beta] = made.groups;
	const own = `sections/${graded.section.id}/assessments/${made.assessment.id}/scores/${citra.id}`;
	await callApi(page, 'PUT', own, { value: 6000, groupId: alfa!.id });
	await page.goto(`/sections/${graded.section.id}/scores`);

	await cell(page, 'Esai', ada).fill('82');
	await expect(panel(page).getByText('Sangat baik')).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(cell(page, 'Esai', bima)).toHaveValue('82');
	await expect(page.getByText('Kelompok 1, Esai: 82 tersimpan.')).toBeVisible();
	await expect(cell(page, 'Esai', citra)).toHaveValue('60');
	await expect(cell(page, 'Esai', citra)).toHaveAccessibleDescription('Nilai khusus');
	await expect(cell(page, 'Esai', dewi)).toHaveValue('');
	await expectFits(page);
	await expectAccessible(page);

	const membership = `sections/${graded.section.id}/assignments/${made.assignmentId}/group-memberships`;
	await callApi(page, 'PUT', `${membership}/${citra.id}`, { groupId: beta!.id });
	await cell(page, 'Esai', citra).fill('70');
	await page.keyboard.press('Enter');
	await expect(page.getByText(`${citra.name} sudah pindah kelompok`)).toBeVisible();
	await expect(cell(page, 'Esai', citra)).toHaveValue('60');
	await cell(page, 'Esai', citra).fill('');
	await page.keyboard.press('Enter');
	await expect(cell(page, 'Esai', citra)).toHaveAccessibleDescription('');
	const { scores, groupScores } = await readScores(page, graded.section.id);
	expect(scores[made.assessment.id] ?? {}).toEqual({});
	expect(groupScores[made.assessment.id]).toEqual({ [alfa!.id]: 8200 });
	await page.setViewportSize(TABLET);
	await expect(page.getByRole('rowheader', { name: 'Rata-rata Kelas' })).toBeVisible();
	await expectFits(page);
});

test('a number that is not saved stays, holds the lecturer back and can be sent again', async ({
	page
}) => {
	await signInAsNewLecturer(page);
	const { section, assessments, students } = await createGradedSection(page, 1, EXAMPLE);
	const student = students[0]!;
	const base = `sections/${section.id}/assessments`;
	for (const [index, { value }] of EXAMPLE.entries()) {
		if (value === undefined) continue;
		const path = `${base}/${assessments[index]!.id}/scores/${student.id}`;
		await callApi(page, 'PUT', path, { value, groupId: null });
	}
	await page.goto(`/sections/${section.id}/scores`);
	await expect(page.getByRole('main').getByText('Muat ulang')).toBeVisible();
	await chooseOnPhone(page, 'UAS');
	const exam = cell(page, 'UAS', student);
	await page.route('**/api/sections/*/assessments/**', (route) => route.abort());
	await exam.fill('79');
	await expect(panel(page).getByText('Belum lengkap').first()).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(describedBy(page, NOT_SAVED)).toBeVisible();
	await expect(exam).toHaveValue('79');
	await expect(exam).toBeFocused();
	await expectAccessible(page);

	const materials = page.getByRole('link', { name: 'Materi', exact: true });
	await materials.click();
	const dialog = page.getByRole('dialog', { name: 'Nilai belum tersimpan' });
	await expect(dialog.getByRole('button', { name: 'Tetap di sini' })).toBeFocused();
	await expectAccessible(page);
	await page.keyboard.press('Enter');
	await expect(dialog).toHaveCount(0);
	await expect(exam).toHaveValue('79');

	await page.unroute('**/api/sections/*/assessments/**');
	await page.getByRole('button', { name: `Coba lagi: UAS: ${student.name}` }).click();
	await expect(panel(page).getByText('80,78')).toBeVisible();
	await expect(panel(page).getByText('Nilai akhir, huruf mutu A')).toBeVisible();
	await expect(describedBy(page, NOT_SAVED)).toHaveCount(0);
	await expect(exam).toBeFocused();
	await expectFits(page);
	await materials.click();
	await expect(page.getByText('Belum ada materi.')).toBeVisible();
});
