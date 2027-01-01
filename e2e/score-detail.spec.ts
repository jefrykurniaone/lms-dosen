import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import { clearCoursework, signInAsNewLecturer } from './classroom.ts';
import {
	callApi,
	createGradedSection,
	createGroupAssessment,
	type GradedStudent
} from './grading.ts';

type Scene = { sectionId: string; ada: GradedStudent; bima: GradedStudent };

const LARGE_SCREEN = 1024;
const PHONE = { width: 390, height: 844 };
const TABLET = { width: 820, height: 1100 };
const HISTORY = 'Riwayat nilai';
const SEPARATE = 'Bedakan nilai: Esai';
const RESTORE = 'Kembalikan ke nilai kelompok: Esai';

test.afterEach(clearCoursework);

const cell = (page: Page, { name }: GradedStudent) =>
	page.getByRole('textbox', { name: `Esai: ${name}`, exact: true });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Rincian nilai' });
const opener = (page: Page, { name }: GradedStudent) =>
	page.getByRole('button', { name: `Rincian ${name}` });
const entries = (detail: Locator) => detail.getByRole('group').getByRole('listitem');
const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < LARGE_SCREEN;
const detailOf = (page: Page, { name }: GradedStudent) =>
	isNarrow(page) ? page.getByRole('dialog', { name }) : panel(page);

async function openDetail(page: Page, student: GradedStudent): Promise<Locator> {
	if (isNarrow(page)) await opener(page, student).click();
	else await cell(page, student).focus();
	return detailOf(page, student);
}

async function closeDetail(page: Page) {
	if (!isNarrow(page)) return;
	await page.getByRole('button', { name: 'Kembali ke tabel' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function typeScore(page: Page, student: GradedStudent, value: string, saved: string) {
	await cell(page, student).fill(value);
	await page.keyboard.press('Enter');
	await expect(page.getByText(saved)).toBeVisible();
}

async function makeScene(page: Page): Promise<Scene> {
	const graded = await createGradedSection(page, 2, [{ component: 'Kuis', name: 'Kuis 1' }]);
	const [ada, bima] = graded.students as [GradedStudent, GradedStudent];
	const wanted = { component: 'Tugas', name: 'Esai', hasRubric: true };
	await createGroupAssessment(page, graded, wanted, [[ada, bima]]);
	return { sectionId: graded.section.id, ada, bima };
}

async function expectNothingToSeparate(page: Page, { ada }: Scene) {
	const detail = await openDetail(page, ada);
	const separate = detail.getByRole('button', { name: SEPARATE });
	await expect(separate).toBeDisabled();
	await expect(separate).toHaveAccessibleDescription(
		'Kelompok 1 belum punya nilai, jadi belum bisa dibedakan.'
	);
	await detail.getByText(HISTORY).click();
	await expect(detail.getByText('Belum ada perubahan.')).toBeVisible();
	await closeDetail(page);
}

async function expectOrigin(page: Page, { ada }: Scene) {
	const detail = await openDetail(page, ada);
	const tasks = detail.getByRole('listitem').filter({ hasText: 'Tugas, bobot 25%' });
	await expect(tasks).toContainText('82,55');
	await expect(tasks).toContainText('Sumbangan ke nilai akhir: 20,64');
	await expect(detail.getByText('Masih kosong: Kuis 1')).toBeVisible();
	await expect(detail.getByText('Kelompok 1: 82,55')).toBeVisible();
}

async function separateOneMember(page: Page, { ada, bima }: Scene) {
	await detailOf(page, ada).getByRole('button', { name: SEPARATE }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(cell(page, ada)).toBeFocused();
	await expect(cell(page, ada)).toHaveAccessibleDescription('Nilai khusus');
	await page.keyboard.type('60');
	await page.keyboard.press('Enter');
	await expect(page.getByText(`${ada.name}, Esai: 60 tersimpan.`)).toBeVisible();
	await typeScore(page, bima, '90', 'Kelompok 1, Esai: 90 tersimpan.');
	await expect(cell(page, ada)).toHaveValue('60');
	await expect(cell(page, ada)).toHaveAccessibleDescription('Nilai khusus');
}

async function openFailedHistory(page: Page, detail: Locator) {
	const address = '**/score-changes?**';
	await page.route(address, (route) => route.abort());
	await detail.getByText(HISTORY).click();
	await expect(detail.getByRole('alert')).toContainText('Riwayat gagal dimuat.');
	await page.unroute(address);
	await detail.getByRole('button', { name: 'Coba lagi' }).click();
	await expect(entries(detail)).toHaveCount(2);
	await expect(detail.getByRole('alert')).toHaveCount(0);
}

async function returnToGroupScore(page: Page, { ada }: Scene) {
	const detail = await openDetail(page, ada);
	await expect(detail.getByText('Nilai khusus: 60')).toBeVisible();
	const restore = detail.getByRole('button', { name: RESTORE });
	await expect(restore).toHaveAccessibleDescription('Kalau dikembalikan, yang berlaku: 90.');
	await openFailedHistory(page, detail);
	await restore.click();
	await expect(detail.getByRole('button', { name: SEPARATE })).toBeFocused();
	await expect(entries(detail)).toHaveText([
		/Esai[\s\S]*60 menjadi 90[\s\S]*Kembali ke nilai kelompok[\s\S]*WIB, oleh Dosen Contoh/,
		/Esai[\s\S]*82,55 menjadi 60[\s\S]*Diketik/,
		/Esai[\s\S]*kosong menjadi 82,55[\s\S]*Nilai kelompok diubah/
	]);
	await expectAccessible(page);
	await closeDetail(page);
	await expect(cell(page, ada)).toHaveValue('90');
}

async function expectLateHistoryDropped(page: Page, { ada, bima }: Scene) {
	await openDetail(page, bima);
	await closeDetail(page);
	const held = Promise.withResolvers<void>();
	await page.route(`**/score-changes?studentId=${ada.id}`, async (route) => {
		await held.promise;
		await route.continue();
	});
	const first = await openDetail(page, ada);
	await first.getByText(HISTORY).click();
	await expect(first.getByText('Memuat…')).toBeVisible();
	await closeDetail(page);
	const second = await openDetail(page, bima);
	await second.getByText(HISTORY).click();
	await expect(entries(second)).toHaveCount(2);
	const late = page.waitForResponse((response) => response.url().includes(`studentId=${ada.id}`));
	held.resolve();
	await (await late).finished();
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
	await expect(entries(second)).toHaveText([/82,55 menjadi 90/, /kosong menjadi 82,55/]);
}

async function removeStudent(page: Page, sectionId: string, { id }: GradedStudent) {
	type Listed = { enrollments: { id: string; student: { id: string } }[] };
	const base = `sections/${sectionId}/enrollments`;
	const { enrollments } = await callApi<Listed>(page, 'GET', base);
	const found = enrollments.find(({ student }) => student.id === id);
	await callApi(page, 'PATCH', `${base}/${found?.id}`, { status: 'removed' });
}

async function expectReadOnlyWhenRemoved(page: Page, { sectionId, bima }: Scene) {
	await closeDetail(page);
	await removeStudent(page, sectionId, bima);
	await page.getByRole('button', { name: 'Muat ulang', exact: true }).click();
	await expect(page.getByText('Nilai sudah dimuat ulang.')).toBeVisible();
	if (isNarrow(page)) {
		await page.getByLabel('Tampilkan yang dikeluarkan').check();
		await opener(page, bima).click();
	}
	const detail = detailOf(page, bima);
	await expect(detail.getByText('Dikeluarkan', { exact: true })).toBeVisible();
	await expect(detail.getByText('Kelompok 1: 90')).toBeVisible();
	await expect(detail.getByRole('button', { name: /nilai/i })).toHaveCount(0);
	await closeDetail(page);
}

async function showTable(page: Page) {
	await page.setViewportSize(TABLET);
	await expect(page.locator('table')).toHaveCount(1);
}

async function expectSheetReturnsFocus(page: Page, { ada }: Scene) {
	await showTable(page);
	await opener(page, ada).press('Enter');
	const sheet = detailOf(page, ada);
	await expect(sheet.getByRole('heading', { name: 'Asal nilai akhir' })).toBeVisible();
	await expectAccessible(page);
	await page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);
	await expect(opener(page, ada)).toBeFocused();
}

async function expectFocusAfterRotation(page: Page, { ada }: Scene) {
	await page.setViewportSize(PHONE);
	await expect(page.locator('table')).toHaveCount(0);
	await opener(page, ada).press('Enter');
	const sheet = detailOf(page, ada);
	await expect(sheet).toBeVisible();
	await showTable(page);
	await page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);
	await expect(opener(page, ada)).toBeFocused();
}

async function expectSectionDetailsAfterLeaving(page: Page) {
	await expect(panel(page)).toBeVisible();
	await page.getByRole('link', { name: 'Materi', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Rincian Kelas' })).toBeVisible();
	await expect(panel(page)).toHaveCount(0);
}

test('a separate score outlives a new group score, and the history says how', async ({ page }) => {
	await signInAsNewLecturer(page);
	const scene = await makeScene(page);
	await page.goto(`/sections/${scene.sectionId}/scores`);
	await expectNothingToSeparate(page, scene);
	await typeScore(page, scene.ada, '82,55', 'Kelompok 1, Esai: 82,55 tersimpan.');
	await expectOrigin(page, scene);
	await separateOneMember(page, scene);
	await returnToGroupScore(page, scene);
	await expectLateHistoryDropped(page, scene);
	await expectReadOnlyWhenRemoved(page, scene);
	await expectSheetReturnsFocus(page, scene);
	await expectFocusAfterRotation(page, scene);
	await expectSectionDetailsAfterLeaving(page);
});
