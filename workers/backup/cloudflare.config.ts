import { bindings, defineConfig, exports, triggers } from 'cf/config';
import { LOCAL_DATABASE_ID } from '../../cloudflare.config.ts';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

const WORKER_NAME = 'lms-dosen-backup';
const SUNDAY_0200_WIB_IN_UTC = '0 19 * * SAT';
const DATABASE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const LOCAL_ACCOUNT_ID = '0'.repeat(32);
const LOCAL_MODES = new Set([undefined, 'development', 'production', 'test']);
const DEPLOYED_MODES = new Map([
	['uji', { name: `${WORKER_NAME}-uji`, idVariable: 'D1_DATABASE_ID_UJI' }],
	['produksi', { name: WORKER_NAME, idVariable: 'D1_DATABASE_ID_PRODUKSI' }]
]);

type Resources = { name: string; databaseId: string; accountId: string };

function requiredId(mode: string, variable: string, shape: RegExp): string {
	const id = process.env[variable] ?? '';
	if (shape.test(id) && id !== LOCAL_DATABASE_ID) return id;
	const problem = id ? 'does not hold a valid id' : 'is not set';
	throw new Error(
		`Mode "${mode}" needs the environment variable ${variable}, but it ${problem}. See docs/backup-restore.md.`
	);
}

function resourcesFor(mode: string | undefined): Resources {
	if (LOCAL_MODES.has(mode)) {
		const name = `${WORKER_NAME}-local`;
		return { name, databaseId: LOCAL_DATABASE_ID, accountId: LOCAL_ACCOUNT_ID };
	}
	const deployed = DEPLOYED_MODES.get(String(mode));
	if (!deployed) {
		const known = [...DEPLOYED_MODES.keys()].join(' or ');
		throw new Error(`Unknown mode "${mode}". To deploy, use ${known}.`);
	}
	return {
		name: deployed.name,
		databaseId: requiredId(String(mode), deployed.idVariable, DATABASE_ID),
		accountId: requiredId(String(mode), 'CLOUDFLARE_ACCOUNT_ID', ACCOUNT_ID)
	};
}

export default defineConfig(({ mode }) => {
	const { name, databaseId, accountId } = resourcesFor(mode);
	return {
		worker: {
			name,
			entrypoint,
			compatibilityDate: '2026-12-01',
			workersDev: false,
			previewUrls: false,
			triggers: [triggers.scheduled({ schedule: SUNDAY_0200_WIB_IN_UTC })],
			exports: {
				BackupWorkflow: exports.workflow({ name })
			},
			env: {
				ACCOUNT_ID: bindings.text(accountId),
				DATABASE_ID: bindings.text(databaseId),
				D1_EXPORT_TOKEN: bindings.secret(),
				BACKUPS: bindings.r2({ name })
			}
		}
	};
});
