import { expect, type Locator, type Page } from '@playwright/test';

const MENU_NAME = /^(Menu akun|Account menu)$/;
const SIGN_OUT_NAME = /^(Keluar|Sign out)$/;
const LANGUAGE_CODES = { 'Bahasa Indonesia': 'id', English: 'en' } as const;

export function headerToggle(page: Page): Locator {
	return page.getByRole('banner').getByRole('button', { name: MENU_NAME });
}

export function headerPanel(page: Page): Locator {
	return page.getByRole('dialog', { name: MENU_NAME });
}

export async function openHeader(
	page: Page,
	press: (toggle: Locator) => Promise<void> = (toggle) => toggle.click()
): Promise<Locator> {
	const banner = page.getByRole('banner');
	const toggle = headerToggle(page);
	const panel = headerPanel(page);
	await expect(toggle.or(banner.getByRole('button', { name: SIGN_OUT_NAME }))).toBeVisible();
	if (!(await toggle.isVisible())) return banner;
	if (!(await panel.isVisible())) await press(toggle);
	await expect(panel.locator(':focus')).toHaveCount(1);
	return panel;
}

export async function closeHeader(page: Page) {
	const panel = headerPanel(page);
	if (!(await panel.isVisible())) return;
	await page.keyboard.press('Escape');
	await expect(panel).toHaveCount(0);
}

export async function expectInHeader(page: Page, text: string) {
	await expect(await openHeader(page)).toContainText(text);
	await closeHeader(page);
}

export async function useLanguage(page: Page, language: keyof typeof LANGUAGE_CODES) {
	const html = page.locator('html');
	const code = LANGUAGE_CODES[language];
	if ((await html.getAttribute('lang')) !== code) {
		const controls = await openHeader(page);
		await controls.getByRole('button', { name: language }).click();
	}
	await expect(html).toHaveAttribute('lang', code);
}
