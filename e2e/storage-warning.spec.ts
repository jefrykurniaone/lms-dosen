import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { cfArguments, type LinkTarget } from '../scripts/lecturer-link.ts';
import type { SqlStatement } from '../src/lib/server/setup-links.ts';
import { expectAccessible } from './axe.ts';
import {
	addSampleStudent,
	createSampleSection,
	signInAsNewLecturer,
	signInAsStudent
} from './classroom.ts';
import { useLanguage } from './header.ts';

const TARGET: LinkTarget = { kind: 'local', persistTo: '.cloudflare/state-e2e' };
const STORAGE_API = '**/api/storage-limits';
const WARNING_BYTES = 7_000_000_000;
const LIMIT_BYTES = 9_000_000_000;
const SHOWN_BYTES = 7_250_000_000;
const NARROWEST_WIDTH = 320;
const NARROW_HEIGHT = 640;
const SETTLE_MS = 300;
const TITLE = 'Peringatan ruang file';
const ADD_FILE = `insert into files (id, name, format, size_bytes, state, uploaded_by, created_at) select ?, 'contoh.pdf', 'pdf', ?, 'attached', id, ? from users where role = 'lecturer' limit 1`;

const addedFiles: string[] = [];

function runSql(statement: SqlStatement) {
	execFileSync('node_modules/.bin/cf', cfArguments(TARGET, [statement]), { stdio: 'pipe' });
}

function removeAddedFiles() {
	for (const id of addedFiles.splice(0)) {
		runSql({ sql: 'delete from files where id = ?', params: [id] });
	}
}

async function fillStorageTo(page: Page, usedBytes: number) {
	removeAddedFiles();
	const response = await page.request.get('/api/storage-limits');
	const { storage } = (await response.json()) as { storage: { usedBytes: number } };
	const id = randomUUID();
	const size = String(usedBytes - storage.usedBytes);
	runSql({ sql: ADD_FILE, params: [id, size, String(Date.now())] });
	addedFiles.push(id);
}

function warningOf(page: Page) {
	return page.getByRole('status').filter({ hasText: TITLE });
}

function usage(used: string) {
	return `${used} GB dari 9 GB sudah terpakai.`;
}

function recordStorageCalls(page: Page): string[] {
	const calls: string[] = [];
	page.on('request', (request) => {
		if (request.url().endsWith('/api/storage-limits')) calls.push(request.url());
	});
	return calls;
}

async function visit(page: Page, path: string) {
	const answered = page.waitForResponse(STORAGE_API);
	await page.goto(path);
	await answered;
}

async function follow(page: Page, name: string) {
	const answered = page.waitForResponse(STORAGE_API);
	await page.getByRole('navigation', { name: 'Menu Kelas' }).getByRole('link', { name }).click();
	await answered;
}

async function countAnnouncements(page: Page) {
	await page.addInitScript((title) => {
		new MutationObserver((records) => {
			const spoken = records
				.filter(({ target }) => target instanceof Element && target.closest('[role="status"]'))
				.flatMap(({ addedNodes }) => [...addedNodes])
				.filter((node) => node.textContent?.includes(title));
			if (spoken.length === 0) return;
			const { dataset } = document.documentElement;
			dataset.announced = String(Number(dataset.announced ?? 0) + spoken.length);
		}).observe(document, { childList: true, subtree: true });
	}, TITLE);
}

async function expectAnnounced(page: Page, times: number) {
	await expect(warningOf(page)).toBeVisible();
	await expect(page.locator('html')).toHaveAttribute('data-announced', String(times));
}

async function expectNoWarning(page: Page) {
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await page.waitForTimeout(SETTLE_MS);
	await expect(page.getByText(TITLE)).toHaveCount(0);
}

async function expectFits(page: Page) {
	const width = page.viewportSize()?.width;
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

test.afterEach(removeAddedFiles);

test('the warning starts at exactly 7 GB', async ({ page }) => {
	await signInAsNewLecturer(page);
	await fillStorageTo(page, WARNING_BYTES - 1);
	await visit(page, '/');
	await expectNoWarning(page);

	await fillStorageTo(page, WARNING_BYTES);
	await visit(page, '/');
	await expect(warningOf(page)).toContainText(usage('7'));
	await expect(warningOf(page)).toContainText('Unggahan baru ditolak saat ruang penuh.');
	await expect(warningOf(page)).toContainText('materi atau tugas lama mengembalikan ruang');
});

test('the used space is never rounded up to the limit', async ({ page }) => {
	await signInAsNewLecturer(page);
	await fillStorageTo(page, LIMIT_BYTES - 1);
	await visit(page, '/');
	await expect(warningOf(page)).toContainText(usage('8,9'));
});

test('the number follows the chosen language', async ({ page }) => {
	await signInAsNewLecturer(page);
	await fillStorageTo(page, SHOWN_BYTES);
	await visit(page, '/');
	await expect(warningOf(page)).toContainText(usage('7,2'));
	await useLanguage(page, 'English');
	await expect(page.getByRole('status').filter({ hasText: 'File storage warning' })).toContainText(
		'7.2 GB of 9 GB used.'
	);
});

test('every work page shows it without widening the screen', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	await fillStorageTo(page, SHOWN_BYTES);
	const usual = page.viewportSize()!;
	for (const path of ['/', '/catalog', `/sections/${section.id}`]) {
		for (const size of [usual, { width: NARROWEST_WIDTH, height: NARROW_HEIGHT }]) {
			await page.setViewportSize(size);
			await visit(page, path);
			await expect(warningOf(page)).toContainText(usage('7,2'));
			await expectFits(page);
			await expectAccessible(page);
		}
	}
});

test('each new page address reads the number again and announces it once', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	await fillStorageTo(page, SHOWN_BYTES);
	await countAnnouncements(page);
	const calls = recordStorageCalls(page);
	await visit(page, `/sections/${section.id}`);
	await expectAnnounced(page, 1);
	await follow(page, 'Mahasiswa');
	await expectAnnounced(page, 2);
	await follow(page, 'Pengaturan');
	await expectAnnounced(page, 3);
	expect(calls).toHaveLength(3);
});

test('a slow answer for an earlier page is ignored', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const gate = Promise.withResolvers<void>();
	const late = { usedBytes: SHOWN_BYTES, warningBytes: WARNING_BYTES, limitBytes: LIMIT_BYTES };
	await page.route(
		STORAGE_API,
		async (route) => {
			await gate.promise;
			await route.fulfill({ json: { storage: late } });
		},
		{ times: 1 }
	);
	await page.goto(`/sections/${section.id}`);
	await follow(page, 'Mahasiswa');
	const answered = page.waitForResponse(STORAGE_API);
	gate.resolve();
	await answered;
	await expectNoWarning(page);
});

test('a failed read shows no warning and no error', async ({ page }) => {
	await signInAsNewLecturer(page);
	await fillStorageTo(page, SHOWN_BYTES);
	await page.route(STORAGE_API, (route) => route.abort());
	const failed = page.waitForEvent('requestfailed');
	await page.goto('/');
	await failed;
	await expectNoWarning(page);
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
});

test('a student sees no warning and never asks for it', async ({ page }) => {
	await signInAsNewLecturer(page);
	const section = await createSampleSection(page);
	const student = await addSampleStudent(page, section.id);
	await fillStorageTo(page, SHOWN_BYTES);
	await signInAsStudent(page, student);
	const calls = recordStorageCalls(page);
	for (const path of ['/', '/catalog', `/sections/${section.id}`, '/password']) {
		await page.goto(path);
		await page.waitForLoadState('networkidle');
		await expectNoWarning(page);
	}
	expect(calls).toEqual([]);
});
