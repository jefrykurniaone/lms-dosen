import { expect, type Locator, type Page } from '@playwright/test';

const READ = 'clipboard-read';
const WRITE = 'clipboard-write';

async function allowClipboard(page: Page) {
	const context = page.context();
	const isWebKit = context.browser()?.browserType().name() === 'webkit';
	await context.grantPermissions(isWebKit ? [READ] : [READ, WRITE]);
}

export async function copyPassword(page: Page, dialog: Locator, password: string) {
	await allowClipboard(page);
	await dialog.getByRole('button', { name: 'Salin password' }).click();
	await expect(dialog.getByText('Password disalin.')).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(password);
}
