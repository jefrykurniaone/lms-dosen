import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { cfArguments } from '../scripts/lecturer-link.ts';
import { expectAccessible } from './axe.ts';
import {
	clearCoursework,
	createSampleSection,
	signInAsNewLecturer,
	type SampleSection
} from './classroom.ts';

type Component = { id: string; name: string; weight: number };
type Scheme = {
	revision: number;
	components: Component[];
	rubricMinimums: number[];
	letterGrades: { name: string; minimum: number }[];
};

const NARROWEST = { width: 320, height: 640 };
const PARALLEL_NAME = '1B';
const APPLIES = 'Berlaku untuk 1A dan 1B';
const PROPOSAL = 'Ini baru usulan. Simpan dulu, setelah itu nilai bisa diisi.';
const SAVED = 'Skema penilaian disimpan.';
const TOO_PRECISE = 'Paling banyak 2 angka di belakang koma.';
const NOT_FULL = 'Jumlah bobot harus tepat 100%.';
const SAVED_WEIGHTS = ['27,5', '12,5', '10', '20', '30'];

test.afterEach(clearCoursework);

function originOf(): string {
	return new URL(String(test.info().project.use.baseURL)).origin;
}

async function createParallel(page: Page, section: SampleSection): Promise<string> {
	const opened = await page.request.get(`/api/sections/${section.id}`);
	const { program, course, term } = (
		(await opened.json()) as {
			section: Record<'program' | 'course' | 'term', { id: string }>;
		}
	).section;
	const data = {
		programId: program.id,
		courseId: course.id,
		termId: term.id,
		name: PARALLEL_NAME
	};
	const headers = { origin: originOf() };
	const created = await page.request.post('/api/sections', { data, headers });
	return ((await created.json()) as { section: { id: string } }).section.id;
}

async function readScheme(page: Page, sectionId: string): Promise<Scheme> {
	const response = await page.request.get(`/api/sections/${sectionId}/grading-scheme`);
	return ((await response.json()) as { scheme: Scheme }).scheme;
}

async function renameOnAnotherDevice(page: Page, sectionId: string, name: string) {
	const scheme = await readScheme(page, sectionId);
	const [first, ...others] = scheme.components;
	const data = { ...scheme, components: [{ ...first, name }, ...others] };
	const path = `/api/sections/${sectionId}/grading-scheme`;
	const response = await page.request.put(path, { data, headers: { origin: originOf() } });
	expect(response.ok()).toBe(true);
}

function addAssessment(componentId: string) {
	const sql = `insert into assessments (id, scheme_id, component_id, name, name_key, has_rubric, position, created_at, updated_at)
		select ?, scheme_id, id, 'Ujian akhir', 'ujian akhir', 0, 0, 0, 0 from grading_components where id = ?`;
	const target = { kind: 'local', persistTo: '.cloudflare/state-e2e' } as const;
	const statements = [{ sql, params: [randomUUID(), componentId] }];
	execFileSync('node_modules/.bin/cf', cfArguments(target, statements), { stdio: 'pipe' });
}

const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const nameOf = (page: Page, row: number) => field(page, `Nama komponen ${row}`);
const weightOf = (page: Page, row: number) => field(page, `Bobot komponen ${row} (%)`);
const letterOf = (page: Page, row: number) => field(page, `Huruf mutu ${row}`);
const minimumOf = (page: Page, row: number) => field(page, `Batas bawah huruf mutu ${row}`);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const total = (page: Page) => page.locator('form output');

async function expectRows(page: Page, inputOf: typeof nameOf, values: string[]) {
	for (const [index, value] of values.entries()) {
		await expect(inputOf(page, index + 1)).toHaveValue(value);
	}
	await expect(inputOf(page, values.length + 1)).toHaveCount(0);
}

async function expectProposal(page: Page) {
	await expect(page.getByText(APPLIES)).toBeVisible();
	await expect(page.getByText(PROPOSAL)).toBeVisible();
	await expectRows(page, nameOf, ['Tugas', 'Kuis', 'Keaktifan', 'UTS', 'UAS']);
	await expectRows(page, weightOf, ['25', '15', '10', '20', '30']);
	await expectRows(page, letterOf, ['A', 'B', 'C', 'D', 'E']);
	await expectRows(page, minimumOf, ['80', '70', '60', '50', '0']);
	const grades = ['Sangat kurang', 'Kurang', 'Cukup', 'Baik', 'Sangat baik'];
	for (const [index, value] of ['0', '20', '41', '61', '81'].entries()) {
		await expect(field(page, `Batas bawah ${grades[index]}`)).toHaveValue(value);
	}
	await expect(field(page, 'Batas bawah Sangat kurang')).not.toBeEditable();
}

async function saveTwoChangedWeights(page: Page, puts: string[]) {
	await weightOf(page, 1).fill('27,125');
	await button(page, 'Simpan skema').click();
	await expect(weightOf(page, 1)).toBeFocused();
	await expect(weightOf(page, 1)).toHaveAccessibleDescription(TOO_PRECISE);
	expect(puts).toHaveLength(0);

	await weightOf(page, 1).fill('27,5');
	await weightOf(page, 2).fill('12.5');
	await expect(total(page)).toHaveText('100% dari 100%');
	await weightOf(page, 2).press('Enter');
	await expect(page.getByText(SAVED)).toBeVisible();
	await expect(page.getByText(PROPOSAL)).toHaveCount(0);
	expect(puts).toHaveLength(1);
}

async function tryShortTotal(page: Page, puts: string[]) {
	await weightOf(page, 1).fill('22,5');
	await expect(total(page)).toHaveText('95% dari 100%, kurang 5%');
	await button(page, 'Simpan skema').click();
	await expect(weightOf(page, 1)).toBeFocused();
	await expect(weightOf(page, 1)).toHaveAccessibleDescription(NOT_FULL);
	expect(puts).toHaveLength(1);
	await expectAccessible(page);
}

async function addAndRemoveByKeyboard(page: Page) {
	await button(page, 'Tambah komponen').press('Enter');
	await expect(nameOf(page, 6)).toBeFocused();
	await page.keyboard.type('Praktikum');
	await page.keyboard.press('Tab');
	await page.keyboard.press('Tab');
	await expect(button(page, 'Hapus Praktikum')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(button(page, 'Tambah komponen')).toBeFocused();
	await expect(nameOf(page, 6)).toHaveCount(0);

	await button(page, 'Tambah huruf mutu').press('Enter');
	await expect(letterOf(page, 6)).toBeFocused();
	for (let presses = 0; presses < 3; presses += 1) await page.keyboard.press('Tab');
	await expect(button(page, 'Hapus huruf mutu 6')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(button(page, 'Tambah huruf mutu')).toBeFocused();
	await expect(letterOf(page, 6)).toHaveCount(0);
}

async function splitLetterAndReload(page: Page) {
	await button(page, 'Tambah huruf mutu di bawah A').press('Enter');
	await expect(letterOf(page, 2)).toBeFocused();
	await page.keyboard.type('AB');
	await page.keyboard.press('Tab');
	await page.keyboard.type('75');
	await page.keyboard.press('Enter');
	await expect(page.getByText(SAVED)).toBeVisible();

	await page.reload();
	await expectRows(page, letterOf, ['A', 'AB', 'B', 'C', 'D', 'E']);
	await expectRows(page, minimumOf, ['80', '75', '70', '60', '50', '0']);
}

async function meetNewerScheme(page: Page, sectionId: string) {
	await renameOnAnotherDevice(page, sectionId, 'Latihan');
	await nameOf(page, 1).fill('Pekerjaan rumah');
	await button(page, 'Simpan skema').click();
	const alert = page.getByRole('alert').filter({ hasText: 'diubah dari perangkat lain' });
	await expect(alert).toBeVisible();
	await expect(nameOf(page, 1)).toHaveValue('Pekerjaan rumah');
	await expectAccessible(page);

	await button(page, 'Muat skema terbaru').press('Enter');
	await expect(nameOf(page, 1)).toHaveValue('Latihan');
	await expect(nameOf(page, 1)).toBeFocused();
	await expect(alert).toHaveCount(0);
}

async function refuseUsedComponent(page: Page, sectionId: string) {
	const { components } = await readScheme(page, sectionId);
	addAssessment(String(components.at(-1)?.id));
	await button(page, 'Hapus UAS').click();
	await weightOf(page, 1).fill('57,5');
	await button(page, 'Simpan skema').click();
	await expect(page.getByRole('alert')).toContainText(
		'Komponen UAS masih berisi penilaian, jadi tidak bisa dihapus.'
	);
	await expect(nameOf(page, 5)).toHaveValue('UAS');
	await expect(nameOf(page, 5)).toBeFocused();
	await expect(weightOf(page, 1)).toHaveValue('57,5');
}

test('a lecturer sets one grading scheme for the parallel classes', async ({ page }) => {
	test.slow();
	const puts: string[] = [];
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const parallelId = await createParallel(page, section);
	page.on('request', (request) => {
		if (request.method() === 'PUT') puts.push(request.url());
	});
	await page.goto(`/sections/${section.id}/scores/scheme`);
	await expectProposal(page);
	await expectAccessible(page);

	await saveTwoChangedWeights(page, puts);
	await tryShortTotal(page, puts);

	await page.goto(`/sections/${parallelId}/scores/scheme`);
	await expect(page.getByText(APPLIES)).toBeVisible();
	await expectRows(page, weightOf, SAVED_WEIGHTS);
	await addAndRemoveByKeyboard(page);
	await splitLetterAndReload(page);
	await meetNewerScheme(page, parallelId);
	await refuseUsedComponent(page, parallelId);

	await page.setViewportSize(NARROWEST);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(NARROWEST.width);
	await expectAccessible(page);
});
