import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectAccessible } from './axe.ts';
import { closeHeader, headerPanel, headerToggle, openHeader, useLanguage } from './header.ts';

type Viewer = { name?: string; role?: 'lecturer' | 'student'; mustChangePassword?: boolean };

const SESSION_API = '**/api/auth/get-session';
const SIGN_OUT_API = '**/api/auth/sign-out';
const SECTIONS_API = '**/api/sections';
const NAME = 'Dosen Contoh';
const LONG_NAME = `Mahasiswa Contoh Dengan Nama Karangan Yang Panjang ${'Sekali'.repeat(12)}`;
const PROFILE = 'Profil';
const CHANGE_PASSWORD = 'Ganti password';
const SIGN_OUT = 'Keluar';
const SIGN_OUT_FAILED = 'Gagal keluar. Coba lagi.';
const NO_SECTIONS = 'Belum ada Kelas.';
const PHONE = { width: 390, height: 844 };
const NARROW = { width: 320, height: 640 };
const LANDSCAPE = { width: 640, height: 320 };
const TABLET = { width: 768, height: 844 };
const WIDE = { width: 1920, height: 1080 };
const MAXIMUM_HEADER_PX = 60;
const WIDE_HEADER_PX = 53;
const MINIMUM_TOUCH_PX = 44;

async function mockSession(page: Page, viewer: Viewer = {}) {
	const user = { name: NAME, username: 'dosen.contoh', role: 'lecturer', ...viewer };
	await page.route(SESSION_API, (route) => route.fulfill({ json: { user } }));
	await page.route(SECTIONS_API, (route) => route.fulfill({ json: { sections: [] } }));
	await page.route(SIGN_OUT_API, (route) => route.fulfill({ json: {} }));
}

async function showHome(page: Page, viewer?: Viewer) {
	await mockSession(page, viewer);
	await page.goto('/');
	await expect(page.getByText(NO_SECTIONS)).toBeVisible();
}

const headerHeight = (page: Page) =>
	page.getByRole('banner').evaluate((header) => header.getBoundingClientRect().height);
const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

async function expectOneRow(page: Page, width: number, label: string) {
	expect.soft(await headerHeight(page), label).toBeLessThanOrEqual(MAXIMUM_HEADER_PX);
	expect.soft(await pageWidth(page), label).toBe(width);
}

async function expectUnlocked(page: Page) {
	await expect(page.locator('[data-slot="sheet-overlay"]')).toHaveCount(0);
	await expect(page.locator('body')).toHaveCSS('pointer-events', 'auto');
	await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden');
}

async function expectSignedOut(page: Page) {
	await expect(page).toHaveURL(/\/login$/);
	await expect(headerPanel(page)).toHaveCount(0);
	await expect(headerToggle(page)).toHaveCount(0);
	await expect(page.getByRole('main')).toBeFocused();
	await expectUnlocked(page);
}

async function closeByKeyboard(page: Page, close: Locator) {
	await page.keyboard.press('Alt+KeyT');
	await page.keyboard.press('Tab');
	await page.keyboard.press('Tab');
	await expect(close).toBeFocused();
	await page.keyboard.press('Enter');
}

test.describe('on a phone', () => {
	test.use({ viewport: PHONE, hasTouch: true });

	test('the header stays one row in both languages with a long name', async ({ page }) => {
		await showHome(page, { name: LONG_NAME });
		for (const language of ['Bahasa Indonesia', 'English'] as const) {
			await useLanguage(page, language);
			await closeHeader(page);
			for (const size of [PHONE, NARROW]) {
				await page.setViewportSize(size);
				await expectOneRow(page, size.width, `${size.width} px, ${language}`);
				const panel = await openHeader(page);
				await expect(panel).toContainText(LONG_NAME);
				expect(await panel.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
				await closeHeader(page);
			}
		}
	});

	test('the panel lists the account controls in order, large enough and accessible', async ({
		page
	}) => {
		await showHome(page);
		const order = [NAME, PROFILE, CHANGE_PASSWORD, 'English', 'Pakai mode gelap', SIGN_OUT].join(
			'.*'
		);
		for (const size of [PHONE, NARROW]) {
			await page.setViewportSize(size);
			await expect(headerToggle(page)).toHaveAttribute('aria-expanded', 'false');
			await expectAccessible(page);
			const panel = await openHeader(page);
			await expect(headerToggle(page)).toHaveAttribute('aria-expanded', 'true');
			await expect(panel).toHaveText(new RegExp(order, 's'));
			const heights = await panel
				.locator('a, button')
				.evaluateAll((all) => all.map((control) => control.getBoundingClientRect().height));
			expect(heights).toHaveLength(6);
			expect(Math.min(...heights)).toBeGreaterThanOrEqual(MINIMUM_TOUCH_PX);
			await expectAccessible(page);
			await closeHeader(page);
		}
	});

	test('the panel is used and closed with the keyboard alone', async ({ page }) => {
		await showHome(page);
		for (let presses = 0; presses < 3; presses += 1) await page.keyboard.press('Tab');
		await expect(headerToggle(page)).toBeFocused();
		await page.keyboard.press('Enter');
		const panel = headerPanel(page);
		const close = panel.getByRole('button', { name: 'Tutup' });
		await expect(close).toBeFocused();
		for (const next of [
			panel.getByRole('link', { name: PROFILE }),
			panel.getByRole('link', { name: CHANGE_PASSWORD }),
			panel.getByRole('button', { name: 'English' }),
			panel.getByRole('button', { name: 'Pakai mode gelap' }),
			panel.getByRole('button', { name: SIGN_OUT }),
			close
		]) {
			await page.keyboard.press('Tab');
			await expect(next).toBeFocused();
		}
		await page.keyboard.press('Escape');
		await expect(panel).toHaveCount(0);
		await expect(headerToggle(page)).toBeFocused();
	});

	test('the mode and the language change from the panel', async ({ page }) => {
		await showHome(page);
		const panel = await openHeader(page);
		await panel.getByRole('button', { name: 'Pakai mode gelap' }).click();
		await expect(page.locator('html')).toHaveClass(/dark/);
		await expect(panel.getByRole('button', { name: 'Pakai mode terang' })).toBeFocused();
		await panel.getByRole('button', { name: 'English' }).click();
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		await expect(headerPanel(page)).toHaveCount(0);
		await expect(await openHeader(page)).toContainText('Change password');
	});

	test('the panel closes on the way to another page, and on the same page', async ({ page }) => {
		await showHome(page);
		for (const isAlreadyThere of [false, true]) {
			const panel = await openHeader(page);
			const link = panel.getByRole('link', { name: CHANGE_PASSWORD });
			if (isAlreadyThere) await expect(link).toHaveAttribute('aria-current', 'page');
			await link.click();
			await expect(page).toHaveURL(/\/password$/);
			await expect(headerPanel(page)).toHaveCount(0);
			await expectUnlocked(page);
		}
	});

	test('signing out from the panel closes it and keeps the focus', async ({ page }) => {
		await showHome(page);
		await (await openHeader(page)).getByRole('button', { name: SIGN_OUT }).click();
		await expectSignedOut(page);
		await expect(page.getByRole('banner').getByRole('button', { name: 'English' })).toBeVisible();
	});

	test('a session that ends while the panel is open leaves nothing stuck', async ({ page }) => {
		const gate = Promise.withResolvers<undefined>();
		const error = { code: 'unauthenticated', message: '', status: 401, fields: [] };
		await mockSession(page);
		await page.route(SECTIONS_API, async (route) => {
			await gate.promise;
			await route.fulfill({ status: 401, json: { error } });
		});
		await page.goto('/');
		await openHeader(page);
		gate.resolve(undefined);
		await expectSignedOut(page);
	});

	test('a student who must change the password can sign out', async ({ page }) => {
		await mockSession(page, { role: 'student', mustChangePassword: true });
		await page.goto('/');
		await expect(page).toHaveURL(/\/password$/);
		const panel = await openHeader(page);
		await expect(panel.getByRole('link', { name: PROFILE })).toHaveCount(0);
		await panel.getByRole('button', { name: SIGN_OUT }).click();
		await expectSignedOut(page);
	});

	test('a failed sign-out toast is closed by mouse, touch and keyboard', async ({ page }) => {
		await showHome(page);
		await page.route(SIGN_OUT_API, (route) => route.abort());
		const panel = await openHeader(page);
		const signOut = panel.getByRole('button', { name: SIGN_OUT });
		const toast = page.locator('[data-sonner-toast]').filter({ hasText: SIGN_OUT_FAILED });
		const close = toast.getByRole('button', { name: 'Tutup' });
		for (const dismiss of [
			() => close.click(),
			() => close.tap(),
			() => closeByKeyboard(page, close)
		]) {
			await signOut.click();
			await expect(toast).toBeVisible();
			await expect(page.locator('[aria-live]').filter({ has: toast }).first()).toBeAttached();
			expect(await toast.evaluate((item) => item.closest('[aria-hidden], [inert]'))).toBeNull();
			await expectAccessible(page);
			await dismiss();
			await expect(toast).toHaveCount(0);
			await expect(panel).toBeVisible();
		}
		await expect(panel).toBeFocused();
		await signOut.click();
		await expect(toast).toBeVisible();
		await closeHeader(page);
		await expect(headerToggle(page)).toBeFocused();
		await close.tap();
		await expect(toast).toHaveCount(0);
		await expectUnlocked(page);
	});

	test('a signed-out header keeps its two buttons and no burger', async ({ page }) => {
		await page.goto('/login');
		const banner = page.getByRole('banner');
		for (const size of [PHONE, NARROW]) {
			await page.setViewportSize(size);
			await expect(banner.getByRole('button', { name: 'English' })).toBeVisible();
			await expect(banner.getByRole('button', { name: 'Pakai mode gelap' })).toBeVisible();
			await expect(headerToggle(page)).toHaveCount(0);
			await expectOneRow(page, size.width, `${size.width} px`);
		}
	});

	test('only the header has a burger icon', async ({ page }) => {
		await showHome(page);
		const burgers = page.locator('svg.lucide-menu');
		const classList = page.getByRole('button', { name: 'Daftar Kelas' });
		await expect(classList.locator('svg.lucide-panel-left')).toBeVisible();
		await expect(burgers).toHaveCount(1);
		await openHeader(page);
		await expect(burgers).toHaveCount(1);
		await closeHeader(page);
		await page.setViewportSize(TABLET);
		await expect(classList).toBeVisible();
		await expect(burgers).toHaveCount(0);
	});

	test('a window that grows past 768 px drops the panel for good', async ({ page }) => {
		await showHome(page);
		await openHeader(page);
		await page.setViewportSize(TABLET);
		await expect(headerPanel(page)).toHaveCount(0);
		await expectUnlocked(page);
		const banner = page.getByRole('banner');
		await banner.getByRole('button', { name: 'Pakai mode gelap' }).click();
		await banner.getByRole('button', { name: SIGN_OUT }).focus();
		await page.keyboard.press('Tab');
		await expect(banner.getByRole('button', { name: 'English' })).toBeFocused();
		await page.setViewportSize({ ...TABLET, width: TABLET.width - 1 });
		await expect(headerToggle(page)).toHaveAttribute('aria-expanded', 'false');
		await expect(headerPanel(page)).toHaveCount(0);
		await expect(banner.getByRole('button', { name: SIGN_OUT })).toHaveCount(0);
	});

	test('every control is reachable on a low landscape screen', async ({ page }) => {
		await page.setViewportSize(LANDSCAPE);
		await showHome(page, { name: LONG_NAME });
		const panel = await openHeader(page);
		for (const control of await panel.locator('a, button').all()) {
			await control.focus();
			await expect(control).toBeInViewport({ ratio: 1 });
		}
		await panel.getByRole('button', { name: SIGN_OUT }).click();
		await expectSignedOut(page);
	});
});

test.describe('on a wide screen', () => {
	test.use({ viewport: WIDE });

	test('the header is as before, without a burger', async ({ page }) => {
		await showHome(page);
		const banner = page.getByRole('banner');
		await expect(banner).toContainText(NAME);
		await expect(banner.getByRole('link', { name: PROFILE })).toBeVisible();
		await expect(banner.getByRole('link', { name: CHANGE_PASSWORD })).toBeVisible();
		await expect(banner.getByRole('button')).toHaveText(['Keluar', 'English', '']);
		await expect(headerToggle(page)).toHaveCount(0);
		await expect(page.locator('svg.lucide-menu')).toHaveCount(0);
		expect(await headerHeight(page)).toBe(WIDE_HEADER_PX);
	});
});
