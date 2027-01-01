import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	saveSampleScheme,
	signInAsNewLecturer,
	type SampleStudent
} from './classroom.ts';
import { readScores } from './grading.ts';
import { useLanguage } from './header.ts';

const TITLE = 'Proyek Logika';
const DUE = '2090-01-05T23:59:59.999+07:00';
const FIRST = 'Kelompok 1';
const SECOND = 'Kelompok 2';
const UNSCORED = 'Kelompok 3';
const CANCEL = 'Cancel';
const LOW = 8000;
const HIGH = 9000;
const OWN = 7500;

test.afterEach(clearCoursework);

async function call<T>(page: Page, method: string, path: string, data?: object): Promise<T> {
	const origin = new URL(String(test.info().project.use.baseURL)).origin;
	const response = await page.request.fetch(path, { method, data, headers: { origin } });
	expect(response.ok(), `${method} ${path}`).toBe(true);
	return (await response.json()) as T;
}

async function gradedAssignment(page: Page, sectionId: string, student: SampleStudent) {
	const section = `/api/sections/${sectionId}`;
	const sample = { title: TITLE, instructions: '', kind: 'group', dueAt: DUE };
	const { assignment } = await call<{ assignment: { id: string } }>(
		page,
		'POST',
		`${section}/assignments`,
		{ ...sample, attachmentFileIds: [] }
	);
	const [component] = await saveSampleScheme(page, sectionId);
	const assessment = { componentId: component!.id, name: TITLE, hasRubric: false };
	const made = await call<{ assessment: { id: string } }>(page, 'POST', `${section}/assessments`, {
		...assessment,
		assignmentId: assignment.id
	});
	const api = `${section}/assignments/${assignment.id}`;
	const groups: string[] = [];
	for (const [name, value] of [
		[FIRST, LOW],
		[SECOND, HIGH]
	] as const) {
		const { group } = await call<{ group: { id: string } }>(page, 'POST', `${api}/groups`, {
			name
		});
		const path = `${section}/assessments/${made.assessment.id}/group-scores/${group.id}`;
		await call(page, 'PUT', path, { value });
		groups.push(group.id);
	}
	type Roster = { ungroupedStudents: { id: string; studentNumber: string }[] };
	const { ungroupedStudents } = await call<Roster>(page, 'GET', `${api}/groups`);
	const found = ungroupedStudents.find((other) => other.studentNumber === student.studentNumber);
	await call(page, 'PUT', `${api}/group-memberships/${found!.id}`, { groupId: groups[0] });
	const address = `/sections/${sectionId}/assignments/${assignment.id}`;
	return { address, assessmentId: made.assessment.id };
}

async function choose(page: Page, student: SampleStudent, group: string) {
	const choice = page.getByRole('combobox', { name: new RegExp(student.studentNumber) });
	await choice.click();
	await choice.selectOption({ label: group });
}

async function addScoredStudent(page: Page, sectionId: string, assessmentId: string) {
	const student = await addSampleStudent(page, sectionId);
	const { students } = await readScores(page, sectionId);
	const { id } = students.find((other) => other.studentNumber === student.studentNumber)!;
	const path = `/api/sections/${sectionId}/assessments/${assessmentId}/scores/${id}`;
	await call(page, 'PUT', path, { value: OWN, groupId: null });
	return student;
}

async function expectCancelledMove(page: Page, student: SampleStudent) {
	const dialog = page.getByRole('dialog');
	await useLanguage(page, 'English');
	await choose(page, student, UNSCORED);
	await expect(dialog).toContainText(
		'Their score stays 75 as an individual score and does not follow the group score.'
	);
	await expectAccessible(page);
	await dialog.getByRole('button', { name: CANCEL, exact: true }).click();
	const choice = page.getByRole('combobox', { name: new RegExp(student.studentNumber) });
	await expect(choice).toHaveValue('');
	await expect(page.getByRole('heading', { name: `${UNSCORED} (0)` })).toBeVisible();
	await useLanguage(page, 'Bahasa Indonesia');
}

async function expectConfirmedMove(page: Page, student: SampleStudent) {
	const dialog = page.getByRole('dialog');
	await choose(page, student, UNSCORED);
	await expect(dialog).toContainText(
		'Nilainya tetap 75 sebagai nilai khusus, dan tidak mengikuti nilai kelompok.'
	);
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Pindahkan', exact: true }).click();
	await expect(page.getByRole('heading', { name: `${UNSCORED} (1)` })).toBeVisible();
}

async function expectOwnScoreStaysOnMove(page: Page, sectionId: string, assessmentId: string) {
	const address = new URL(page.url()).pathname;
	await call(page, 'POST', `/api${address}/groups`, { name: UNSCORED });
	const student = await addScoredStudent(page, sectionId, assessmentId);
	await page.reload();
	await expectCancelledMove(page, student);
	await expectConfirmedMove(page, student);

	await page.goto(`/sections/${sectionId}/scores`);
	const cell = page.getByRole('textbox', { name: `${TITLE}: ${student.name}`, exact: true });
	await expect(cell).toHaveValue('75');
	await expect(cell).toHaveAccessibleDescription('Nilai khusus');

	await page.goto(address);
	await choose(page, student, 'Belum punya kelompok');
	await expect(page.getByRole('heading', { name: `${UNSCORED} (0)` })).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function expectBlockedDeletion(page: Page, texts: string[], action: string, cancel: string) {
	await page.getByRole('button', { name: action, exact: true }).click();
	const dialog = page.getByRole('dialog');
	for (const text of texts) await expect(dialog).toContainText(text);
	await expect(dialog.getByRole('button', { name: /^(Hapus|Delete)$/ })).toHaveCount(0);
	await expectAccessible(page);
	await dialog.getByRole('button', { name: cancel, exact: true }).click();
	await expect(dialog).toHaveCount(0);
}

test('a move into a graded group says how the score changes', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const student = await addSampleStudent(page, section.id);
	const { address, assessmentId } = await gradedAssignment(page, section.id, student);
	await page.goto(address);
	const dialog = page.getByRole('dialog');
	await expect(page.getByText('Sudah dinilai, kelompok ini tidak bisa dihapus.')).toHaveCount(2);
	await expect(page.getByRole('button', { name: `Hapus ${FIRST}` })).toHaveCount(0);

	await choose(page, student, SECOND);
	await expect(dialog).toContainText('Nilainya berubah dari 80 menjadi 90.');
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Pindahkan', exact: true }).click();
	await expect(page.getByRole('heading', { name: `${SECOND} (1)` })).toBeVisible();

	await useLanguage(page, 'English');
	await choose(page, student, FIRST);
	await expect(dialog).toContainText('Their score changes from 90 to 80.');
	await expectAccessible(page);
	await dialog.getByRole('button', { name: CANCEL, exact: true }).click();
	await expect(dialog).toHaveCount(0);

	const blocked = ['This assignment cannot be deleted.', 'Empty the scores first'];
	await expectBlockedDeletion(page, blocked, 'Delete assignment', CANCEL);
	await useLanguage(page, 'Bahasa Indonesia');
	const refused = ['Tugas ini tidak bisa dihapus.', 'Kosongkan dulu nilainya'];
	await expectBlockedDeletion(page, refused, 'Hapus tugas', 'Batal');

	await expectOwnScoreStaysOnMove(page, section.id, assessmentId);
});
