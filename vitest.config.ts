import { existsSync } from 'node:fs';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const BUILT_WORKER = './.cloudflare/output/v1/workers/default';
const MIGRATIONS = './drizzle';
const MINIMUM_LINE_COVERAGE = 80;

export default defineConfig({
	plugins: [
		cloudflareTest(async () => ({
			config: true,
			main: `${BUILT_WORKER}/bundle/index.js`,
			miniflare: {
				assets: { directory: `${BUILT_WORKER}/assets`, binding: 'ASSETS' },
				bindings: {
					TEST_MIGRATIONS: existsSync(MIGRATIONS) ? await readD1Migrations(MIGRATIONS) : []
				}
			}
		}))
	],
	test: {
		include: ['src/**/*.test.ts'],
		setupFiles: ['./test/setup.ts'],
		coverage: {
			enabled: true,
			provider: 'istanbul',
			include: ['src/**/*.ts'],
			exclude: ['src/**/*.d.ts', 'src/lib/components/ui/**'],
			reporter: ['text', 'lcovonly'],
			thresholds: { lines: MINIMUM_LINE_COVERAGE }
		}
	}
});
