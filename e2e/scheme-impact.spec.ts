import { expect, test, type Locator, type Page } from '@playwright/test';
import { sheetOf, summaryOf } from '../src/lib/scoring/score-sheet.ts';
import type { SectionScores } from '../src/lib/server/section-scores.ts';
import { expectAccessible } from './axe.ts';
import {
	clearCoursework,
	createSampleSection,
	signInAsNewLecturer,
	type SampleComponent,
	type SampleSection
} from './classroom.ts';
import {
	callApi,
	createAssessment,
	createParallelSection,
	enrollStudents,
	readScores
} from './grading.ts';

type Marks = [number, number][];
type Impact = { name: string; scores: number; letters: number; visible: number };

const SCHEME = {
	revision: null,
	components: [
		{ id: null, name: 'Tugas', weight: 5000 },
		{ id: null, name: 'Ujian', weight: 5000 }
	],
	rubricMinimums: [0, 2000, 4100, 6100, 8100],
	letterGrades: [
		{ name: 'A', minimum: 8000 },
		{ name: 'B', minimum: 7000 },
		{ name: 'E', minimum: 0 }
	]
};
const FIRST_MARKS: Marks = [
	[9000, 7000],
	[8000, 8000],
	[7000, 9000]
];
const PARALLEL_MARKS: Marks = [
	[6000, 6000],
	[9000, 5000]
];
const IMPACTS: Impact[] = [
	{ name: '1A', scores: 2, letters: 1, visible: 2 },
	{ name: '1B', scores: 1, letters: 0, visible: 1 }
];

test.afterEach(clearCoursework);

async function saveScheme(page: Page, sectionId: string): Promise<SampleComponent[]> {
	const path = `sections/${sectionId}/grading-scheme`;
	type Saved = { scheme: { components: SampleComponent[] } };
	return (await callApi<Saved>(page, 'PUT', path, SCHEME)).scheme.components;
}

async function fillScores(page: Page, sectionId: string, ids: string[], marks: Marks) {
	await enrollStudents(page, sectionId, marks.length);
	const { students } = await readScores(page, sectionId);
	for (const [row, values] of marks.entries()) {
		for (const [column, value] of values.entries()) {
			const path = `sections/${sectionId}/assessments/${ids[column]}/scores/${students[row]?.id}`;
			await callApi(page, 'PUT', path, { value, groupId: null });
		}
	}
}

async function createGradedClasses(page: Page, section: SampleSection): Promise<string> {
	const graded = { section, components: await saveScheme(page, section.id) };
	const ids: string[] = [];
	for (const [component, name] of [
		['Tugas', 'Esai'],
		['Ujian', 'Ujian tulis']
	] as const) {
		const { id } = await createAssessment(page, graded, { component, name });
		const path = `sections/${section.id}/assessments/${id}`;
		await callApi(page, 'PATCH', path, { isPublished: true });
		ids.push(id);
	}
	const parallelId = await createParallelSection(page, section.id, '1B');
	await fillScores(page, section.id, ids, FIRST_MARKS);
	await fillScores(page, parallelId, ids, PARALLEL_MARKS);
	return parallelId;
}

async function resultsOf(page: Page, sectionId: string) {
	const answer = await callApi<SectionScores>(page, 'GET', `sections/${sectionId}/scores`);
	const sheet = sheetOf(answer)!;
	return sheet.students.map(({ id }) => summaryOf(sheet, id));
}

async function expectImpacts(dialog: Locator) {
	for (const { name, scores, letters, visible } of IMPACTS) {
		const row = dialog.getByRole('listitem').filter({ hasText: `Kelas ${name}` });
		await expect(row).toContainText(`Nilai akhir berubah: ${scores} mahasiswa`);
		await expect(row).toContainText(`Huruf mutu berubah: ${letters} mahasiswa`);
		await expect(row).toContainText(`${visible} mahasiswa sudah melihat nilai akhirnya`);
	}
}

async function expectSaved(
	page: Page,
	sectionIds: string[],
	before: Awaited<ReturnType<typeof resultsOf>>[]
) {
	for (const [index, sectionId] of sectionIds.entries()) {
		const after = await resultsOf(page, sectionId);
		const old = before[index]!;
		const scores = after.filter((result, row) => result.finalScore !== old[row]?.finalScore);
		const letters = after.filter((result, row) => result.letterGrade !== old[row]?.letterGrade);
		expect([scores.length, letters.length]).toEqual([
			IMPACTS[index]?.scores,
			IMPACTS[index]?.letters
		]);
	}
}

const weightOf = (page: Page, row: number) =>
	page.getByLabel(`Bobot komponen ${row} (%)`, { exact: true });

test('a lecturer sees who a new weight touches before saving it', async ({ page }) => {
	const puts: string[] = [];
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const sectionIds = [section.id, await createGradedClasses(page, section)];
	const before = await Promise.all(sectionIds.map((id) => resultsOf(page, id)));
	await page.goto(`/sections/${section.id}/scores/scheme`);
	page.on('request', (request) => {
		if (request.method() === 'PUT') puts.push(request.url());
	});
	const save = page.getByRole('button', { name: 'Simpan skema', exact: true });
	const dialog = page.getByRole('dialog', { name: 'Dampak ke nilai akhir' });

	await weightOf(page, 1).fill('60');
	await weightOf(page, 2).fill('40');
	await page.route(`**/api/sections/${sectionIds[1]}/scores`, (route) => route.abort(), {
		times: 1
	});
	await weightOf(page, 2).press('Enter');
	await expect(dialog).toContainText('Nilai salah satu Kelas gagal dimuat');
	await expect(dialog.getByRole('button', { name: 'Simpan tanpa hitungan' })).toBeVisible();
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Coba lagi' }).click();
	await expectImpacts(dialog);
	await expectAccessible(page);

	await dialog.getByRole('button', { name: 'Batal' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(save).toBeFocused();
	await expect(weightOf(page, 1)).toHaveValue('60');
	await expect(weightOf(page, 2)).toHaveValue('40');
	expect(puts).toHaveLength(0);

	await save.click();
	await expectImpacts(dialog);
	await dialog.getByRole('button', { name: 'Simpan', exact: true }).click();
	await expect(page.getByText('Skema penilaian disimpan.')).toBeVisible();
	expect(puts).toHaveLength(1);
	await expectSaved(page, sectionIds, before);
});
