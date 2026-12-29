import { expect, test, type BrowserContext, type Route } from '@playwright/test';

const APP_HOST = 'lms.example';
const PLAIN_ADDRESS = `http://${APP_HOST}/`;
const SECURE_ADDRESS = `https://${APP_HOST}/`;
const NO_CONTENT = 204;

async function answerFromPreview(context: BrowserContext, route: Route, preview: string) {
	const address = new URL(route.request().url());
	if (address.hostname !== APP_HOST) return route.abort();
	const target = new URL(`${address.pathname}${address.search}`, preview);
	await route.fulfill({ response: await context.request.fetch(target.href) });
}

test('moves a visitor from http to https before the sign-in form', async ({
	page,
	context,
	baseURL
}) => {
	await context.route('**/*', (route) => answerFromPreview(context, route, String(baseURL)));

	await page.goto(PLAIN_ADDRESS, { waitUntil: 'commit' });

	await expect(page).toHaveURL(`${SECURE_ADDRESS}login`);
	await expect(page.getByRole('button', { name: 'Masuk' })).toBeVisible();
});

test('shows nothing over http while the move is still on its way', async ({
	page,
	context,
	baseURL
}) => {
	await context.route('**/*', (route) => answerFromPreview(context, route, String(baseURL)));
	await context.route(SECURE_ADDRESS, (route) => route.fulfill({ status: NO_CONTENT }));
	const move = page.waitForRequest(SECURE_ADDRESS);

	await page.goto(PLAIN_ADDRESS, { waitUntil: 'commit' });
	await move;
	await page.waitForLoadState('networkidle');

	await expect(page.getByRole('main')).toHaveCount(0);
	await expect(page.locator('form')).toHaveCount(0);
	expect(page.url()).toBe(PLAIN_ADDRESS);
});
