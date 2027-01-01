import { expect, test, type Page } from '@playwright/test';
import { readSheet } from 'read-excel-file/node';
import { clearCoursework, signInAsNewLecturer } from './classroom.ts';
import { expectDownloadName } from './download.ts';
import { createGradedSection } from './grading.ts';

const SCORE_WRITES = '**/api/sections/*/assessments/**';

test.afterEach(clearCoursework);

const exportButton = (page: Page) => page.getByRole('button', { name: 'Ekspor Excel' });

test('the Excel file waits for the scores and is not made while one is not saved', async ({
	page
}) => {
	await signInAsNewLecturer(page);
	const { section, students } = await createGradedSection(page, 1, [
		{ component: 'Kuis', name: 'Kuis 1' }
	]);
	const student = students[0]!;
	await page.goto(`/sections/${section.id}/scores`);
	const score = page.getByRole('textbox', { name: `Kuis 1: ${student.name}`, exact: true });

	await page.route(SCORE_WRITES, (route) => route.abort());
	await score.fill('82,5');
	await exportButton(page).click();
	await expect(page.getByText('Nilai belum diekspor')).toBeVisible();

	await page.unroute(SCORE_WRITES);
	const held = Promise.withResolvers<void>();
	await page.route(SCORE_WRITES, async (route) => {
		await held.promise;
		await route.continue();
	});
	await page.getByRole('button', { name: 'Coba simpan lagi' }).click();
	const started = page.waitForEvent('download');
	await exportButton(page).click();
	held.resolve();
	const download = await started;

	const label = section.label.replace(/[^\p{L}\p{N}]+/gu, '-');
	expectDownloadName(download, `nilai-${label}.xlsx`);
	const [, row] = await readSheet(await download.path());
	expect(row?.slice(0, 3)).toEqual([student.studentNumber, student.name, 82.5]);
});
