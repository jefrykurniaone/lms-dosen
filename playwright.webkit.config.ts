import { defineConfig, devices } from '@playwright/test';
import config, { PORT, SERVER_START_TIMEOUT_MS } from './playwright.config.ts';

const ORIGIN = `https://localhost:${PORT}`;
const PHONE_VIEWPORT = { width: 390, height: 844 };

export default defineConfig({
	...config,
	use: { ...config.use, baseURL: ORIGIN, ignoreHTTPSErrors: true },
	webServer: {
		command: 'npm run preview:e2e:https',
		env: { E2E_PORT: PORT },
		url: `${ORIGIN}/api/health`,
		ignoreHTTPSErrors: true,
		timeout: SERVER_START_TIMEOUT_MS
	},
	projects: [{ name: 'phone-webkit', use: { ...devices['iPhone 13'], viewport: PHONE_VIEWPORT } }]
});
