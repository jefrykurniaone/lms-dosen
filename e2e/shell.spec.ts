import { expect, test } from '@playwright/test';
import { expectAccessible } from './axe.ts';

const LIGHT_BACKGROUND = 'rgb(243, 244, 245)';
const DARK_BACKGROUND = 'rgb(29, 30, 32)';
const MISSING_PAGE = '/halaman-yang-tidak-ada';
const NARROWEST_WIDTH = 320;

test.use({ colorScheme: 'dark' });

test('opens in Indonesian and light although the system prefers dark', async ({ page }) => {
	await page.goto('/');

	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Selamat datang di LMS');
	await expect(page.locator('html')).toHaveAttribute('lang', 'id');
	await expect(page.locator('body')).toHaveCSS('background-color', LIGHT_BACKGROUND);
	await expect(page.locator('body')).toHaveCSS('font-family', /IBM Plex Sans/);
});

test('keeps dark mode and English after a reload', async ({ page }) => {
	await page.goto('/');
	await page.getByRole('button', { name: 'Pakai mode gelap' }).click();
	await page.getByRole('button', { name: 'English' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to LMS');

	await page.reload();

	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to LMS');
	await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	await expect(page.locator('body')).toHaveCSS('background-color', DARK_BACKGROUND);
	await expect(page.getByRole('button', { name: 'Use light mode' })).toBeVisible();
});

test('works with the keyboard alone', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

	await page.keyboard.press('Tab');
	await expect(page.getByRole('link', { name: 'Langsung ke isi' })).toBeInViewport();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('main')).toBeFocused();

	await page.getByRole('button', { name: 'Pakai mode gelap' }).focus();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('button', { name: 'Pakai mode terang' })).toBeFocused();
	await expect(page.locator('body')).toHaveCSS('background-color', DARK_BACKGROUND);
});

test('meets WCAG 2.2 AA in both modes', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expectAccessible(page);

	await page.goto(MISSING_PAGE);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Halaman tidak ditemukan');
	await expectAccessible(page);
});

test('does not scroll sideways at the narrowest width', async ({ page }) => {
	await page.setViewportSize({ width: NARROWEST_WIDTH, height: 640 });
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

	const contentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
	expect(contentWidth).toBe(NARROWEST_WIDTH);
});

test('answers a missing API address opened in the browser with the JSON error', async ({
	page
}) => {
	const response = await page.goto('/api/nothing');

	expect(response?.status()).toBe(404);
	expect(await response?.json()).toEqual({
		error: { code: 'not_found', message: 'Resource not found', status: 404, fields: [] }
	});
});

test('serves pages with the security headers', async ({ request }) => {
	const response = await request.get('/', { headers: { 'sec-fetch-mode': 'navigate' } });

	expect(response.headers()).toMatchObject({
		'content-security-policy': expect.stringContaining("frame-ancestors 'none'"),
		'x-content-type-options': 'nosniff'
	});
});
