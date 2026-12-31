import { bindings, defineConfig } from 'cf/config';

type Resources = { name: string; bucketName: string; databaseId: string };

export const LOCAL_DATABASE_ID = '00000000-0000-4000-8000-000000000000';

const WORKER_NAME = 'lms-dosen';
const LOCAL_WORKER_NAME = `${WORKER_NAME}-local`;
const BUCKET_NAME = 'lms-dosen-files';
const DATABASE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const LOCAL_MODES = new Set([undefined, 'development', 'production', 'test', 'e2e']);
const DEPLOYED_MODES = new Map([
	[
		'uji',
		{
			name: `${WORKER_NAME}-uji`,
			bucketName: `${BUCKET_NAME}-uji`,
			idVariable: 'D1_DATABASE_ID_UJI'
		}
	],
	[
		'produksi',
		{ name: WORKER_NAME, bucketName: BUCKET_NAME, idVariable: 'D1_DATABASE_ID_PRODUKSI' }
	]
]);
const LOCAL_RESOURCES: Resources = {
	name: LOCAL_WORKER_NAME,
	bucketName: `${BUCKET_NAME}-local`,
	databaseId: LOCAL_DATABASE_ID
};

function deployedDatabaseId(mode: string, idVariable: string): string {
	const databaseId = process.env[idVariable] ?? '';
	if (DATABASE_ID.test(databaseId) && databaseId !== LOCAL_DATABASE_ID) return databaseId;
	const problem = databaseId ? 'does not hold the UUID of a D1 database' : 'is not set';
	throw new Error(
		`Mode "${mode}" needs the environment variable ${idVariable}, but it ${problem}. See docs/deploy.md.`
	);
}

function resourcesFor(mode: string | undefined): Resources {
	if (LOCAL_MODES.has(mode)) return LOCAL_RESOURCES;
	const deployed = DEPLOYED_MODES.get(String(mode));
	if (!deployed) {
		const known = [...DEPLOYED_MODES.keys()].join(' or ');
		throw new Error(`Unknown mode "${mode}". To deploy, use ${known}.`);
	}
	const { name, bucketName, idVariable } = deployed;
	return { name, bucketName, databaseId: deployedDatabaseId(String(mode), idVariable) };
}

export default defineConfig(({ mode }) => {
	const { name, bucketName, databaseId } = resourcesFor(mode);
	return {
		worker: {
			name,
			compatibilityDate: '2026-12-01',
			compatibilityFlags: ['nodejs_als'],
			previewUrls: false,
			assets: {
				notFoundHandling: 'single-page-application',
				runWorkerFirst: ['/api/*']
			},
			env: {
				DB: bindings.d1({ name, id: databaseId }),
				FILES: bindings.r2({ name: bucketName }),
				SERVER_SECRET: bindings.secret()
			}
		}
	};
});
