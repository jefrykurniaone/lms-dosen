import { bindings, defineConfig } from 'cf/config';

export const LOCAL_DATABASE_ID = '00000000-0000-4000-8000-000000000000';

export default defineConfig({
	worker: {
		name: 'lms-dosen',
		compatibilityDate: '2026-12-01',
		compatibilityFlags: ['nodejs_als'],
		assets: {
			notFoundHandling: 'single-page-application',
			runWorkerFirst: ['/api/*']
		},
		env: {
			DB: bindings.d1({ name: 'lms-dosen', id: LOCAL_DATABASE_ID }),
			SERVER_SECRET: bindings.secret()
		}
	}
});
