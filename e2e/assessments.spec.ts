import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	clearCoursework,
	createSampleSection,
	saveSampleScheme,
	signInAsNewLecturer
} from './classroom.ts';

const TITLE = 'Esai logika';
const DUE_AT = '2030-01-01T00:00:00.000Z';
const NARROWEST = { width: 320, height: 640 };

test.afterEach(clearCoursework);

async function createAssignment(page: Page, sectionId: string): Promise<void> {
	const origin = new URL(String(test.info().project.use.baseURL)).origin;
	const data = {
		title: TITLE,
		instructions: '',
		kind: 'individual',
		dueAt: DUE_AT,
		attachmentFileIds: []
	};
	const path = `/api/sections/${sectionId}/assignments`;
	const response = await page.request.post(path, { data, headers: { origin } });
	expect(response.ok(), `POST ${path}`).toBe(true);
}

async function expectFits(page: Page): Promise<void> {
	const width = page.viewportSize()?.width;
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

async function addFromAssignmentPage(page: Page): Promise<void> {
	await page.getByRole('button', { name: 'Tambahkan ke Nilai', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Tambahkan ke Nilai' });
	await expect(dialog.getByLabel('Nama penilaian')).toHaveValue(TITLE);
	await expect(dialog.getByRole('checkbox', { name: 'Pakai rubrik' })).toBeChecked();
	await dialog.getByLabel('Komponen').selectOption('Tugas');
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Simpan' }).click();
}

test('an assignment added to the grades leaves the list of those missing', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	await saveSampleScheme(page, section.id);
	await createAssignment(page, section.id);
	await page.goto(`/sections/${section.id}/scores`);
	const missing = page.getByRole('link', { name: TITLE });
	await expectAccessible(page);

	await missing.click();
	await expect(page.getByRole('heading', { level: 2, name: TITLE })).toBeVisible();
	await addFromAssignmentPage(page);
	const linked = page.getByText(`Masuk ke Nilai sebagai ${TITLE} (Tugas)`);
	await expect(linked).toBeFocused();
	await expectAccessible(page);
	await page
		.getByRole('navigation', { name: 'Menu Kelas' })
		.getByRole('link', { name: 'Nilai' })
		.click();

	await expect(page.getByText('Tidak ada tugas yang belum masuk.')).toBeVisible();
	await expect(missing).toHaveCount(0);
	const added = page.getByRole('main').getByRole('listitem').filter({ hasText: TITLE });
	await expect(added).toContainText('Draf');
	await page.setViewportSize(NARROWEST);
	await expectFits(page);
	await expectAccessible(page);
});
