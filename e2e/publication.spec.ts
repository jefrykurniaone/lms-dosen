import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	signInAsNewLecturer,
	signInAsStudent
} from './classroom.ts';
import {
	callApi,
	createAssessment,
	createGradedSection,
	createParallelSection,
	readScores
} from './grading.ts';

const ASSESSMENT = 'Kuis 1';
const TITLE = 'Esai logika';
const DUE_AT = '2090-01-05T16:59:59.999Z';
const SCORE = 8000;

test.afterEach(clearCoursework);

const menuButton = (page: Page, status: string) =>
	page.getByRole('button', { name: `${ASSESSMENT}: ${status}. Buka menu` });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function choose(page: Page, status: string, item: string) {
	await menuButton(page, status).press('Enter');
	await page.getByRole('menuitem', { name: item, exact: true }).press('Enter');
}

async function confirmIn(page: Page, title: string, lines: string[], action: string) {
	const dialog = page.getByRole('dialog', { name: title });
	for (const line of lines) await expect(dialog).toContainText(line);
	await expect(button(page, action)).not.toHaveAttribute('aria-disabled', 'true');
	await expectAccessible(page);
	await button(page, action).press('Enter');
	await expect(dialog).toHaveCount(0);
}

test('empty scores get 0, and a published assessment reaches a parallel Kelas', async ({
	page,
	browser
}) => {
	await signInAsNewLecturer(page);
	const { section } = await createGradedSection(page, 2, [{ component: 'Kuis', name: ASSESSMENT }]);
	const parallelId = await createParallelSection(page, section.id, '1B');
	const student = await addSampleStudent(page, parallelId);
	await page.goto(`/sections/${section.id}/scores`);

	await choose(page, 'Draf', 'Isi 0 untuk yang kosong');
	const filled = ['Mahasiswa yang akan diberi 0: 2.'];
	await confirmIn(page, `Isi 0 untuk ${ASSESSMENT}?`, filled, 'Isi 0');
	await expect(page.getByText(`Mahasiswa yang diberi 0 untuk ${ASSESSMENT}: 2.`)).toBeVisible();
	await expect(menuButton(page, 'Draf')).toBeFocused();

	await choose(page, 'Draf', 'Terbitkan');
	const unscored = [
		'Kelas 1A, mahasiswa yang nilainya masih kosong: 0',
		'Kelas 1B, mahasiswa yang nilainya masih kosong: 1'
	];
	await confirmIn(page, `Terbitkan ${ASSESSMENT}?`, unscored, 'Terbitkan');
	await expect(menuButton(page, 'Terbit')).toBeFocused();

	const context = await browser.newContext({ viewport: page.viewportSize() });
	const reader = await context.newPage();
	await signInAsStudent(reader, student);
	await reader.goto(`/sections/${parallelId}/scores`);
	await expect(reader.getByRole('row', { name: ASSESSMENT })).toContainText('Belum dinilai');
	await context.close();

	await choose(page, 'Terbit', 'Tarik');
	await confirmIn(page, `Tarik ${ASSESSMENT}?`, ['1A dan 1B'], 'Tarik');
	await choose(page, 'Draf', 'Hapus penilaian');
	const lost = [
		'Kelas 1A, nilai yang hilang beserta riwayatnya: 2',
		'Kelas 1B, nilai yang hilang beserta riwayatnya: 0'
	];
	await confirmIn(page, `Hapus ${ASSESSMENT}?`, lost, 'Hapus');
	await expect(page.getByText(`Penilaian ${ASSESSMENT} dihapus.`)).toBeVisible();
	await expect(menuButton(page, 'Draf')).toHaveCount(0);
	await expect(page.getByRole('main')).toBeFocused();
});

async function createLinkedAssignment(page: Page) {
	const graded = await createGradedSection(page, 1, []);
	const path = `sections/${graded.section.id}/assignments`;
	const data = { title: TITLE, instructions: '', kind: 'individual', dueAt: DUE_AT };
	const { assignment } = await callApi<{ assignment: { id: string } }>(page, 'POST', path, {
		...data,
		attachmentFileIds: []
	});
	const wanted = { component: 'Tugas', name: 'Esai', assignmentId: assignment.id };
	const current = await createAssessment(page, graded, wanted);
	const other = await createAssessment(page, graded, { component: 'Kuis', name: ASSESSMENT });
	return { ...graded, assignmentId: assignment.id, current, other };
}

async function replaceScoredLink(page: Page, offeredId: string) {
	const checking = '**/assignments/*/submissions';
	await page.route(checking, (route) => route.abort());
	await button(page, 'Ganti').press('Enter');
	const replace = page.getByRole('dialog', { name: `Ganti penilaian untuk ${TITLE}?` });
	const confirm = replace.getByRole('button', { name: 'Ganti' });
	await expect(replace).toContainText('Nilai tugas ini gagal diperiksa.');
	await expect(confirm).toHaveCount(0);
	await page.unroute(checking);
	await replace.getByRole('button', { name: 'Coba lagi' }).press('Enter');
	await expect(replace).toContainText(
		'Jawaban yang terlambat atau belum ada bisa dikumpulkan lagi sampai dinilai di penilaian yang baru'
	);
	await expect(replace.getByLabel('Penilaian')).toHaveValue(offeredId);
	await expect(confirm).not.toHaveAttribute('aria-disabled', 'true');
	await expectAccessible(page);
	await confirm.press('Enter');
}

test('the link of an assignment moves to another assessment and is removed', async ({ page }) => {
	await signInAsNewLecturer(page);
	const { section, students, assignmentId, current, other } = await createLinkedAssignment(page);
	const studentId = students[0]!.id;
	const cellOf = (assessmentId: string) =>
		`sections/${section.id}/assessments/${assessmentId}/scores/${studentId}`;
	await callApi(page, 'PUT', cellOf(current.id), { value: SCORE, groupId: null });
	await page.goto(`/sections/${section.id}/assignments/${assignmentId}`);

	await replaceScoredLink(page, other.id);
	const linked = page.getByText(`Masuk ke Nilai sebagai ${ASSESSMENT} (Kuis)`);
	await expect(linked).toBeFocused();

	await callApi(page, 'PUT', cellOf(other.id), { value: SCORE, groupId: null });
	await button(page, 'Lepas').press('Enter');
	const warnings = [
		`Penilaian ${ASSESSMENT} beserta nilainya tetap ada.`,
		'jawaban yang terlambat atau belum ada bisa dikumpulkan lagi'
	];
	const unlink = page.getByRole('dialog', { name: `Lepas ${TITLE} dari Nilai?` });
	for (const warning of warnings) await expect(unlink).toContainText(warning);
	await expectAccessible(page);
	await unlink.getByRole('button', { name: 'Lepas' }).press('Enter');
	await expect(unlink).toHaveCount(0);
	await expect(button(page, 'Tambahkan ke Nilai')).toBeFocused();

	expect((await readScores(page, section.id)).scores[other.id]?.[studentId]).toBe(SCORE);
	await page.goto(`/sections/${section.id}/scores`);
	await expect(page.getByRole('link', { name: TITLE })).toBeVisible();
	await expect(page.getByText('Tidak ada tugas yang belum masuk.')).toHaveCount(0);
});
