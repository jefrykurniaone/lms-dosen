import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { cfArguments } from '../scripts/lecturer-link.ts';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	clearCoursework,
	createSampleSection,
	saveSampleScheme,
	signInAsNewLecturer,
	signInAsStudent
} from './classroom.ts';

const DUE = '2090-01-05T23:59:59.999+07:00';
const LINK = 'https://youtu.be/abc123';
const OTHER_LINK = 'https://youtu.be/lain';
const MOVED =
	'Belum terkirim, karena Anda sekarang di Beta. File atau link baru Anda masih ada di isian. Kalau Anda menekan Kumpulkan, isinya dikirim untuk Beta.';
const GRADED = 'Jawaban ini sudah dinilai, jadi tidak bisa diubah lagi.';
const KEPT = 'Perubahan Anda tidak terkirim. Jawaban yang sudah dikumpulkan tetap berlaku.';

type Roster = { ungroupedStudents: { id: string }[] };

test.afterEach(clearCoursework);

function runSql(statements: { sql: string; params: string[] }[]) {
	const target = { kind: 'local', persistTo: '.cloudflare/state-e2e' } as const;
	execFileSync('node_modules/.bin/cf', cfArguments(target, statements), { stdio: 'pipe' });
}

function scoreGroup(componentId: string, assignmentId: string, groupId: string) {
	const id = randomUUID();
	const now = String(Date.now());
	runSql([
		{
			sql: 'insert into assessments (id, scheme_id, component_id, name, name_key, has_rubric, position, created_at, updated_at) select ?, scheme_id, id, ?, ?, 1, 0, cast(? as integer), cast(? as integer) from grading_components where id = ?',
			params: [id, 'Esai', 'esai', now, now, componentId]
		},
		{
			sql: 'insert into assessment_links (assessment_id, section_id, assignment_id) select ?, section_id, id from assignments where id = ?',
			params: [id, assignmentId]
		},
		{
			sql: 'insert into group_scores (assessment_id, section_id, group_id, value, updated_at) select ?, section_id, ?, 8250, cast(? as integer) from assignments where id = ?',
			params: [id, groupId, now, assignmentId]
		}
	]);
}

async function call<T>(page: Page, method: string, path: string, data?: object): Promise<T> {
	const { origin } = new URL(String(test.info().project.use.baseURL));
	const response = await page.request.fetch(path, { method, data, headers: { origin } });
	expect(response.ok(), `${method} ${path}`).toBe(true);
	return (await response.json()) as T;
}

async function openAssignment(page: Page) {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const [component] = await saveSampleScheme(page, section.id);
	const student = await addSampleStudent(page, section.id);
	const base = `/api/sections/${section.id}/assignments`;
	const data = { title: 'Esai Logika', instructions: '', dueAt: DUE, attachmentFileIds: [] };
	const made = { ...data, kind: 'group' };
	const { assignment } = await call<{ assignment: { id: string } }>(page, 'POST', base, made);
	const api = `${base}/${assignment.id}`;
	const { ungroupedStudents } = await call<Roster>(page, 'GET', `${api}/groups`);
	const membership = `${api}/group-memberships/${ungroupedStudents[0]!.id}`;
	const groupIds: string[] = [];
	for (const name of ['Alfa', 'Beta']) {
		const { group } = await call<{ group: { id: string } }>(page, 'POST', `${api}/groups`, {
			name
		});
		groupIds.push(group.id);
	}
	const move = (groupId: string) => call(page, 'PUT', membership, { groupId });
	const grade = (groupId: string) => scoreGroup(component!.id, assignment.id, groupId);
	const address = `/sections/${section.id}/assignments/${assignment.id}`;
	return { address, api, student, groupIds: groupIds as [string, string], move, grade };
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const linkField = (page: Page, number: number) =>
	page.getByRole('textbox', { name: `Link YouTube ${number}`, exact: true });
const slot = (page: Page) => page.getByRole('group', { name: /^File \d$/ });

async function upload(page: Page, name: string) {
	const chooser = page.waitForEvent('filechooser');
	await slot(page).getByRole('button', { name: 'Pilih file' }).click();
	const buffer = Buffer.from(`%PDF-1.7\n${name}`);
	await (await chooser).setFiles({ name, mimeType: 'application/pdf', buffer });
	await expect(slot(page).getByRole('button', { name: 'Ganti file' })).toBeVisible();
}

test('work for a new group waits for a second send, and a score locks it', async ({
	page,
	browser
}) => {
	const { address, api, student, groupIds, move, grade } = await openAssignment(page);
	const [alfa, beta] = groupIds;
	await move(alfa);
	const context = await browser.newContext({ viewport: page.viewportSize() });
	const reader = await context.newPage();
	await signInAsStudent(reader, student);
	await reader.goto(address);
	await upload(reader, 'esai.pdf');
	await button(reader, 'Tambah link YouTube').click();
	await linkField(reader, 2).fill(LINK);
	await move(beta);

	await button(reader, 'Kumpulkan').click();
	const notice = reader.getByRole('alert').locator('p');
	await expect(notice).toHaveText(MOVED);
	await expect(slot(reader)).toContainText('esai.pdf');
	await expect(linkField(reader, 2)).toHaveValue(LINK);
	await call(page, 'PATCH', api, { dueAt: new Date().toISOString() });
	await button(reader, 'Kumpulkan').click();
	await expect(reader.getByRole('link', { name: 'Unduh esai.pdf' })).toBeVisible();

	await button(reader, 'Ganti jawaban').click();
	await linkField(reader, 2).fill(OTHER_LINK);
	grade(beta);
	await button(reader, 'Kumpulkan').click();
	await expect(notice).toHaveText(`${KEPT} ${GRADED}`);
	await expect(reader.getByRole('link', { name: LINK })).toBeVisible();
	await expect(button(reader, 'Kumpulkan')).toHaveCount(0);
	await expectAccessible(reader);
	await reader.reload();
	await expect(reader.getByText(GRADED, { exact: true })).toBeVisible();
	await expect(button(reader, 'Ganti jawaban')).toHaveCount(0);
});
