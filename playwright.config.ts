import { defineConfig, devices } from '@playwright/test';

export const PORT = process.env.E2E_PORT ?? '4173';
const ORIGIN = `http://localhost:${PORT}`;
export const SERVER_START_TIMEOUT_MS = 120_000;
export const PHONE_VIEWPORT = { width: 390, height: 844 };
const isCi = Boolean(process.env.CI);

export default defineConfig({
	testDir: 'e2e',
	forbidOnly: isCi,
	workers: 1,
	reporter: isCi ? 'github' : 'list',
	use: { baseURL: ORIGIN, trace: 'retain-on-failure' },
	webServer: {
		command: 'npm run preview:e2e',
		env: { E2E_PORT: PORT },
		url: `${ORIGIN}/api/health`,
		timeout: SERVER_START_TIMEOUT_MS
	},
	projects: [
		{
			name: 'phone',
			use: { ...devices['Desktop Chrome'], viewport: PHONE_VIEWPORT, hasTouch: true }
		},
		{
			name: 'desktop',
			use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } }
		}
	]
});
