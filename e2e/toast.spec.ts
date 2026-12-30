import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import { openHeader } from './header.ts';

const SESSION_API = '**/api/auth/get-session';
const SIGN_OUT_PATH = '/api/auth/sign-out';
const SIGN_OUT_API = `**${SIGN_OUT_PATH}`;
const REDEMPTION_API = '**/api/setup-link-redemptions';
const SETUP_LINK = `/setup#token=${'a'.repeat(64)}&username=dosen.contoh`;
const PASSWORD = 'Kopi-Tubruk-2026';
const SESSION_UNAVAILABLE = 'Server tidak bisa dihubungi. Muat ulang halaman ini.';
const SIGN_OUT_FAILED = 'Gagal keluar. Coba lagi.';
const SECTIONS_API = '**/api/sections';
const NO_SECTIONS = 'Belum ada Kelas.';
const LONGER_THAN_DEFAULT_MS = 10_000;
const MINIMUM_TARGET_PX = 24;
const SUBPIXEL_ERROR_PX = 0.01;
const MINIMUM_GRAPHIC_CONTRAST = 3;
const LIGHT = { destructive: 'rgb(179, 38, 30)', card: 'rgb(255, 255, 255)' };
const DARK = { destructive: 'rgb(227, 170, 163)', card: 'rgb(38, 39, 41)' };

function toastWith(page: Page, text: string) {
	return page.locator('[data-sonner-toast]').filter({ hasText: text });
}

async function showHomeWithFailingSignOut(page: Page) {
	await page.route(SESSION_API, (route) =>
		route.fulfill({ json: { user: { name: 'Dosen Contoh', role: 'student' } } })
	);
	await page.route(SECTIONS_API, (route) => route.fulfill({ json: { sections: [] } }));
	await page.route(SIGN_OUT_API, (route) => route.abort());
	await page.goto('/');
	await expect(page.getByText(NO_SECTIONS)).toBeVisible();
}

async function pressSignOut(page: Page) {
	const header = await openHeader(page);
	const button = header.getByRole('button', { name: 'Keluar' });
	await expect(button).toHaveAttribute('aria-disabled', 'false');
	await button.focus();
	await expect(button).toBeFocused();
	await page.keyboard.press('Enter');
}

async function failSignOut(page: Page) {
	const failure = page.waitForEvent('requestfailed', (request) =>
		request.url().endsWith(SIGN_OUT_PATH)
	);
	await pressSignOut(page);
	await failure;
	await expect(page.getByRole('button', { name: 'Keluar' })).toHaveAttribute(
		'aria-disabled',
		'false'
	);
}

async function showSessionError(page: Page) {
	await page.route(SESSION_API, (route) => route.abort());
	await page.goto('/');
	const toast = toastWith(page, SESSION_UNAVAILABLE);
	await expect(toast).toBeVisible();
	await expect(page).toHaveURL(/\/login$/);
	await expect(page.getByRole('button', { name: 'Masuk' })).toBeVisible();
	return toast;
}

function linearChannel(channel: number): number {
	const value = channel / 255;
	return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color: string): number {
	const channels = (color.match(/\d+(\.\d+)?/g) ?? []).map(Number);
	const [red = NaN, green = NaN, blue = NaN] = channels.map(linearChannel);
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(first: string, second: string): number {
	const firstLuminance = relativeLuminance(first);
	const secondLuminance = relativeLuminance(second);
	const lighter = Math.max(firstLuminance, secondLuminance);
	const darker = Math.min(firstLuminance, secondLuminance);
	return (lighter + 0.05) / (darker + 0.05);
}

async function expectErrorIconColours(page: Page, colours: typeof LIGHT) {
	const toast = toastWith(page, SESSION_UNAVAILABLE);
	const icon = toast.locator('[data-icon] svg');
	await expect(icon).toHaveCSS('color', colours.destructive);
	await expect(toast).toHaveCSS('background-color', colours.card);

	const iconColour = await icon.evaluate((element) => getComputedStyle(element).color);
	const background = await toast.evaluate((element) => getComputedStyle(element).backgroundColor);
	expect(contrastRatio(iconColour, background)).toBeGreaterThanOrEqual(MINIMUM_GRAPHIC_CONTRAST);
}

test('keeps the error toast on screen until it is closed', async ({ page }) => {
	await page.clock.install();
	const toast = await showSessionError(page);

	await page.clock.runFor(LONGER_THAN_DEFAULT_MS);

	await expect(toast).toBeVisible();
});

test('keeps the failed sign-out toast on screen too', async ({ page }) => {
	await page.clock.install();
	await showHomeWithFailingSignOut(page);
	await pressSignOut(page);
	const toast = toastWith(page, SIGN_OUT_FAILED);
	await expect(toast).toBeVisible();

	await page.clock.runFor(LONGER_THAN_DEFAULT_MS);

	await expect(toast).toBeVisible();
});

test('shows one toast for repeated sign-out failures until one succeeds', async ({ page }) => {
	await showHomeWithFailingSignOut(page);
	const toast = toastWith(page, SIGN_OUT_FAILED);
	await failSignOut(page);
	await expect(toast).toBeVisible();
	await failSignOut(page);
	await expect(toast).toHaveCount(1);

	await page.unroute(SIGN_OUT_API);
	await page.route(SIGN_OUT_API, (route) => route.fulfill({ json: {} }));
	await pressSignOut(page);

	await expect(page).toHaveURL(/\/login$/);
	await expect(toast).toHaveCount(0);
});

test('lets a success toast disappear by itself', async ({ page }) => {
	await page.clock.install();
	await page.route(REDEMPTION_API, (route) => route.fulfill({ status: 201, json: {} }));
	await page.goto(SETUP_LINK);
	await page.getByLabel('Password baru', { exact: true }).fill(PASSWORD);
	await page.getByLabel('Ulangi password baru').fill(PASSWORD);
	await page.getByLabel('Ulangi password baru').press('Enter');
	const toast = toastWith(page, 'Password tersimpan. Silakan masuk.');
	await expect(toast).toBeVisible();
	await expect(toast.getByRole('button', { name: 'Tutup' })).toBeVisible();

	await page.clock.runFor(LONGER_THAN_DEFAULT_MS);

	await expect(toast).toHaveCount(0);
});

test('closes with the mouse through a button of at least 24 px', async ({ page }) => {
	const toast = await showSessionError(page);
	const close = toast.getByRole('button', { name: 'Tutup' });

	const size = await close.evaluate((element) => {
		const { width, height } = element.getBoundingClientRect();
		return { width, height };
	});
	expect(size.width + SUBPIXEL_ERROR_PX).toBeGreaterThanOrEqual(MINIMUM_TARGET_PX);
	expect(size.height + SUBPIXEL_ERROR_PX).toBeGreaterThanOrEqual(MINIMUM_TARGET_PX);
	await close.click();

	await expect(toast).toHaveCount(0);
});

test('closes with the keyboard from a visibly focused button', async ({ page }) => {
	const toast = await showSessionError(page);
	const close = toast.getByRole('button', { name: 'Tutup' });

	await page.keyboard.press('Alt+KeyT');
	await page.keyboard.press('Tab');
	await page.keyboard.press('Tab');
	await expect(close).toBeFocused();
	await expect(close).toHaveCSS('outline-style', 'solid');
	await expect(close).toHaveCSS('outline-width', '2px');
	await page.keyboard.press('Enter');

	await expect(toast).toHaveCount(0);
});

test('marks the error with the destructive colour in both modes', async ({ page }) => {
	await showSessionError(page);
	await expectErrorIconColours(page, LIGHT);

	await page.getByRole('button', { name: 'Pakai mode gelap' }).click();

	await expectErrorIconColours(page, DARK);
});

test('meets WCAG 2.2 AA while a toast is shown', async ({ page }) => {
	await showSessionError(page);

	await expectAccessible(page);
});
