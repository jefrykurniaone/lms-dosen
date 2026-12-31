import { execFileSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { cfArguments } from '../scripts/lecturer-link.ts';
import { expectAccessible } from './axe.ts';
import {
	clearCoursework,
	createSampleSection,
	signInAsNewLecturer,
	type SampleStudent
} from './classroom.ts';
import { useLanguage } from './header.ts';

const DUE = '2090-01-05T23:59:59.999+07:00';
const UNUSED_KEY = '0'.repeat(64);
const BATCH_SIZE = 10;
const CLASS_SIZE = 50;
const TWENTY_FIRST = 20;
const FIRST_GROUPED = 12;
const SAME_PLACE_PIXELS = 2;
const NARROWEST = { width: 320, height: 640 };
const UNGROUPED = 'Belum punya kelompok';
const GROUP = 'Kelompok 1';
const UNSAVED = 'Belum disimpan. Tekan Enter.';
const DIALOGS = [
	{
		language: 'Bahasa Indonesia',
		buttons: { cancel: 'Batal', remove: 'Keluarkan' },
		none: UNGROUPED,
		move: 'Pindahkan {name} ke {group}?',
		leave: 'Keluarkan {name} dari {group}?',
		keeps: 'Jawaban {group} tetap milik {group}. {name} tidak bisa lagi membukanya.',
		joins: '{name} ikut memakai jawaban {group} yang sudah masuk.'
	},
	{
		language: 'English',
		buttons: { cancel: 'Cancel', remove: 'Remove' },
		none: 'Without a group',
		move: 'Move {name} to {group}?',
		leave: 'Remove {name} from {group}?',
		keeps: 'The submission of {group} stays with {group}. {name} can no longer open it.',
		joins: '{name} shares the submission that {group} has already sent.'
	}
] as const;

type Way = (page: Page, student: SampleStudent, group: string) => Promise<void>;
test.afterEach(clearCoursework);

async function send<T>(page: Page, method: string, path: string, data: object): Promise<T> {
	const origin = new URL(page.url()).origin;
	const response = await page.request.fetch(path, { method, data, headers: { origin } });
	expect(response.ok(), `${method} ${path}`).toBe(true);
	return (await response.json()) as T;
}

async function importStudents(page: Page, sectionId: string, count: number) {
	const prefix = `9${String(randomInt(10 ** 9)).padStart(9, '0')}`;
	const students = Array.from({ length: count }, (_, index) => {
		const studentNumber = `${prefix}${String(index).padStart(2, '0')}`;
		return { studentNumber, name: `Mahasiswa Contoh ${studentNumber}` };
	});
	const importId = randomUUID();
	for (let start = 0; start < count; start += BATCH_SIZE) {
		const batch = students.slice(start, start + BATCH_SIZE);
		await send(page, 'POST', `/api/sections/${sectionId}/enrollments`, {
			importId,
			batchNumber: start / BATCH_SIZE,
			students: batch.map((student) => ({ ...student, passwordKey: UNUSED_KEY }))
		});
	}
	return students;
}

async function openRoster(page: Page, count: number, groupNames = [GROUP], grouped = count) {
	await signInAsNewLecturer(page);
	await page.goto('/');
	const section = await createSampleSection(page);
	const students = await importStudents(page, section.id, count);
	const list = `/api/sections/${section.id}/assignments`;
	const data = { title: 'Esai Logika', kind: 'group', dueAt: DUE, attachmentFileIds: [] };
	const made = { ...data, instructions: '' };
	const { assignment } = await send<{ assignment: { id: string } }>(page, 'POST', list, made);
	const api = `${list}/${assignment.id}`;
	const groupIds: string[] = [];
	for (const name of groupNames) {
		const made = await send<{ group: { id: string } }>(page, 'POST', `${api}/groups`, { name });
		groupIds.push(made.group.id);
	}
	const address = `/sections/${section.id}/assignments/${assignment.id}`;
	await group(page, api, students.slice(grouped), groupIds[0]!);
	return { students, api, groupIds, address };
}

async function group(page: Page, api: string, students: SampleStudent[], groupId: string) {
	const listed = await page.request.get(`${api}/groups`);
	const { ungroupedStudents } = (await listed.json()) as {
		ungroupedStudents: { id: string; studentNumber: string }[];
	};
	for (const { studentNumber } of students) {
		const found = ungroupedStudents.find((other) => other.studentNumber === studentNumber);
		await send(page, 'PUT', `${api}/group-memberships/${found!.id}`, { groupId });
	}
}

function submitFor(groupId: string, student: SampleStudent) {
	const sql =
		'insert into submissions (id, assignment_id, group_id, submitted_by, submitted_at, revision) select ?, assignment_id, id, (select id from users where username = ?), 0, 1 from assignment_groups where id = ?';
	const params = [randomUUID(), student.studentNumber, groupId];
	const target = { kind: 'local', persistTo: '.cloudflare/state-e2e' } as const;
	execFileSync('node_modules/.bin/cf', cfArguments(target, [{ sql, params }]), { stdio: 'pipe' });
}

function choiceOf(page: Page, { studentNumber }: SampleStudent): Locator {
	return page.getByRole('combobox', { name: new RegExp(studentNumber) });
}

function rowOf(page: Page, { studentNumber }: SampleStudent): Locator {
	return page.getByRole('listitem').filter({ hasText: studentNumber });
}

function heading(page: Page, name: string): Locator {
	return page.getByRole('heading', { name, exact: true });
}

async function topOf(locator: Locator): Promise<number> {
	return (await locator.boundingBox())!.y;
}

async function centre(locator: Locator) {
	await locator.evaluate((element) => element.scrollIntoView({ block: 'center' }));
}

const byMouse: Way = async (page, student, name) => {
	const choice = choiceOf(page, student);
	await choice.click();
	await choice.focus();
	await choice.selectOption({ label: name });
};

const byEnter: Way = async (page, student, name) => {
	await choiceOf(page, student).press(name === UNGROUPED ? 'ArrowUp' : 'ArrowDown');
	await page.keyboard.press('Enter');
};

async function expectPlaceKept(
	page: Page,
	[moved, next]: SampleStudent[],
	name: string,
	choose: () => Promise<void>
) {
	await centre(rowOf(page, moved!));
	const before = await topOf(rowOf(page, moved!));
	await choose();
	await expect(page.getByText(`${moved!.name}: ${name}.`)).toHaveCount(1);
	await expect(choiceOf(page, next!)).toBeFocused();
	const shift = Math.abs((await topOf(rowOf(page, next!))) - before);
	expect(shift).toBeLessThanOrEqual(SAME_PLACE_PIXELS);
}

test('the next row takes the place of one moved down the page', async ({ page }) => {
	const { students, address } = await openRoster(page, CLASS_SIZE);
	await page.goto(address);
	for (const [index, choose] of [byMouse, byEnter].entries()) {
		const pair = students.slice(TWENTY_FIRST + index, TWENTY_FIRST + index + 2);
		await expectPlaceKept(page, pair, GROUP, () => choose(page, pair[0]!, GROUP));
	}
});

test('moving into the list above keeps the place, confirmed or not', async ({ page }) => {
	const { students, address, groupIds } = await openRoster(
		page,
		CLASS_SIZE,
		[GROUP],
		FIRST_GROUPED
	);
	await page.goto(address);
	const confirm = page.getByRole('button', { name: 'Keluarkan', exact: true });
	let index = FIRST_GROUPED + TWENTY_FIRST;
	const moveNext = async (choose: Way, answer?: () => Promise<void>) => {
		const pair = students.slice(index, index + 2);
		index += 1;
		await expectPlaceKept(page, pair, UNGROUPED, async () => {
			await choose(page, pair[0]!, UNGROUPED);
			await answer?.();
		});
	};
	await moveNext(byMouse);
	await moveNext(byEnter);
	await page.addStyleTag({ content: '* { overflow-anchor: none !important }' });
	await moveNext(byMouse);
	await moveNext(byEnter);
	submitFor(groupIds[0]!, students[FIRST_GROUPED]!);
	await page.reload();
	await moveNext(byMouse, () => confirm.click());
	await moveNext(byEnter, () => confirm.press('Enter'));
});

test('the last row hands focus to the one before, the only row to its list', async ({ page }) => {
	const { students, address, api, groupIds } = await openRoster(page, 3, [GROUP, 'Kelompok 2']);
	await group(page, api, [students[2]!], groupIds[1]!);
	await page.goto(address);
	await byEnter(page, students[1]!, GROUP);
	await expect(choiceOf(page, students[0]!)).toBeFocused();
	await byEnter(page, students[0]!, GROUP);
	await expect(heading(page, `${UNGROUPED} (0)`)).toBeFocused();
	await byMouse(page, students[2]!, GROUP);
	await expect(heading(page, 'Kelompok 2 (0)')).toBeFocused();
});

test('ten students are placed one after another by keyboard alone', async ({ page }) => {
	const { students, address } = await openRoster(page, 12);
	await page.goto(address);
	await choiceOf(page, students[0]!).focus();
	for (const [index, student] of students.slice(0, 10).entries()) {
		await expect(choiceOf(page, student)).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		await expect(heading(page, `${GROUP} (${index + 1})`)).toBeVisible();
	}
	await expect(choiceOf(page, students[10]!)).toBeFocused();
	await expect(choiceOf(page, students[10]!)).toBeInViewport();
});

test('focus and place stay with a lecturer who moved on while a save runs', async ({ page }) => {
	const { students, address } = await openRoster(page, CLASS_SIZE, [GROUP], FIRST_GROUPED);
	await page.goto(address);
	const gate = Promise.withResolvers<void>();
	await page.route('**/group-memberships/*', async (route) => {
		await gate.promise;
		await route.continue();
	});
	const first = FIRST_GROUPED + TWENTY_FIRST;
	await centre(rowOf(page, students[first]!));
	await choiceOf(page, students[first]!).press('ArrowUp');
	await page.keyboard.press('Tab');
	await expect(choiceOf(page, students[first + 1]!)).toBeFocused();
	const later = choiceOf(page, students[first + 3]!);
	await later.press('ArrowUp');
	const before = await topOf(rowOf(page, students[first + 3]!));
	gate.resolve();
	await expect(heading(page, `${UNGROUPED} (${FIRST_GROUPED + 1})`)).toBeVisible();
	await expect(later).toBeFocused();
	const shift = Math.abs((await topOf(rowOf(page, students[first + 3]!))) - before);
	expect(shift).toBeLessThanOrEqual(SAME_PLACE_PIXELS);
	await expect(later).toHaveValue('');
	await expect(later).toHaveAccessibleDescription(UNSAVED);
});

for (const opener of ['Space', 'Alt+ArrowDown']) {
	test(`${opener} opens a list that saves on Enter`, async ({ page, browserName }) => {
		test.skip(opener !== 'Space' && browserName !== 'chromium', 'Chromium opens the list on this');
		const { students, address } = await openRoster(page, 2);
		await page.goto(address);
		const sent: string[] = [];
		page.on('request', (request) => {
			if (request.url().includes('/group-memberships/')) sent.push(request.method());
		});
		await choiceOf(page, students[0]!).focus();
		for (const key of [opener, 'ArrowDown', 'Enter']) await page.keyboard.press(key);
		await expect(heading(page, `${GROUP} (1)`)).toBeVisible();
		await expect(choiceOf(page, students[1]!)).toBeFocused();
		expect(sent).toEqual(['PUT']);
	});
}

const fill = (text: string, name: string, group: string) =>
	text.replaceAll('{name}', name).replaceAll('{group}', group);

for (const texts of DIALOGS) {
	test(`the move dialog names what really happens, in ${texts.language}`, async ({ page }) => {
		const [one, two, three] = [GROUP, 'Kelompok 2', 'Kelompok 3'];
		const { students, address, api, groupIds } = await openRoster(page, 3, [one, two, three]);
		for (const index of [0, 1]) {
			await group(page, api, [students[index]!], groupIds[index]!);
			submitFor(groupIds[index]!, students[index]!);
		}
		await page.setViewportSize(NARROWEST);
		await page.goto(address);
		await useLanguage(page, texts.language);
		const [member, loose] = [students[0]!.name, students[2]!.name];
		const kept = fill(texts.keeps, member, one);
		const moves = [
			[0, three, fill(texts.move, member, three), kept],
			[2, one, fill(texts.move, loose, one), fill(texts.joins, loose, one)],
			[0, two, fill(texts.move, member, two), `${kept} ${fill(texts.joins, member, two)}`],
			[0, texts.none, fill(texts.leave, member, one), kept]
		] as const;
		for (const [index, choice, title, body] of moves) {
			await byMouse(page, students[index]!, choice);
			const dialog = page.getByRole('dialog', { name: title, exact: true });
			await expect(dialog.getByText(body, { exact: true })).toBeVisible();
			expect(await page.evaluate('document.documentElement.scrollWidth')).toBe(NARROWEST.width);
			await expectAccessible(page);
			const remove = dialog.getByRole('button', { name: texts.buttons.remove, exact: true });
			await expect(remove).toHaveCount(choice === texts.none ? 1 : 0);
			await dialog.getByRole('button', { name: texts.buttons.cancel }).click();
			await expect(dialog).toHaveCount(0);
		}
	});
}
