import { existsSync } from 'node:fs';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const BUILT_WORKER = './.cloudflare/output/v1/workers/default';
const BACKUP_CONFIG = './workers/backup/cloudflare.config.ts';
const MIGRATIONS = './drizzle';
const MINIMUM_LINE_COVERAGE = 80;
const TEST_SERVER_SECRET = 'insecure-test-only-server-secret-0123456789';
const TEST_EXPORT_TOKEN = 'insecure-test-only-export-token';

const app = {
	plugins: [
		cloudflareTest(async () => ({
			config: true,
			main: `${BUILT_WORKER}/bundle/index.js`,
			miniflare: {
				assets: { directory: `${BUILT_WORKER}/assets`, binding: 'ASSETS' },
				bindings: {
					SERVER_SECRET: TEST_SERVER_SECRET,
					TEST_MIGRATIONS: existsSync(MIGRATIONS) ? await readD1Migrations(MIGRATIONS) : []
				}
			}
		}))
	],
	test: {
		name: 'app',
		include: ['src/**/*.test.ts'],
		setupFiles: ['./test/setup.ts']
	}
};

const backup = {
	plugins: [
		cloudflareTest({
			config: BACKUP_CONFIG,
			miniflare: {
				bindings: { D1_EXPORT_TOKEN: TEST_EXPORT_TOKEN },
				workflows: { BACKUP: { name: 'lms-dosen-backup-local', className: 'BackupWorkflow' } }
			}
		})
	],
	test: {
		name: 'backup',
		include: ['workers/backup/src/**/*.test.ts']
	}
};

const scripts = {
	test: {
		name: 'scripts',
		include: ['scripts/**/*.test.ts']
	}
};

export default defineConfig({
	test: {
		projects: [app, backup, scripts],
		coverage: {
			enabled: true,
			provider: 'istanbul',
			include: ['src/**/*.ts', 'workers/backup/src/**/*.ts'],
			exclude: ['src/**/*.d.ts', 'src/lib/components/ui/**'],
			reporter: ['text', 'lcovonly'],
			thresholds: {
				'src/**': { lines: MINIMUM_LINE_COVERAGE },
				'workers/backup/src/**': { lines: MINIMUM_LINE_COVERAGE }
			}
		}
	}
});
