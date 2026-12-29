import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { copyKey, deleteOldCopies } from './retention.ts';

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
const INSTANCE_ALREADY_EXISTS = '(instance.already_exists)';
const WAIT_FOR_THE_EXPORT = {
	retries: { limit: 20, delay: '10 seconds', backoff: 'constant' }
} as const;

type ExportState = {
	at_bookmark?: string;
	status?: string;
	result?: { signed_url?: string };
};
type ExportAnswer = { success?: boolean; errors?: { code: number }[]; result?: ExportState | null };
type BackupParams = { scheduledTime?: number };

async function askExport(env: Env, bookmark?: string): Promise<ExportState> {
	const address = `${CLOUDFLARE_API}/accounts/${env.ACCOUNT_ID}/d1/database/${env.DATABASE_ID}/export`;
	const response = await fetch(address, {
		method: 'POST',
		headers: {
			authorization: `Bearer ${env.D1_EXPORT_TOKEN}`,
			'content-type': 'application/json'
		},
		body: JSON.stringify({ output_format: 'polling', current_bookmark: bookmark })
	});
	const answer = await response.json<ExportAnswer>().catch(() => null);
	if (response.ok && answer?.success && answer.result) return answer.result;
	const codes = answer?.errors?.map(({ code }) => code).join(', ') || 'none';
	throw new Error(`The D1 export API answered HTTP ${response.status}, error codes: ${codes}`);
}

async function startExport(env: Env): Promise<string> {
	const { at_bookmark: bookmark } = await askExport(env);
	if (!bookmark) throw new Error('The D1 export API gave no bookmark');
	return bookmark;
}

async function download(signedUrl: string): Promise<Response> {
	const dump = await fetch(signedUrl).catch(() => null);
	if (dump?.ok) return dump;
	throw new Error(`The dump download failed with HTTP ${dump?.status ?? 'no answer'}`);
}

async function storeExport(env: Env, bookmark: string, key: string): Promise<number> {
	const { status, result } = await askExport(env, bookmark);
	if (status === 'error') throw new Error('D1 reported that the export failed');
	if (!result?.signed_url) throw new Error('The export is not ready yet');
	const dump = await download(result.signed_url);
	if (!(Number(dump.headers.get('content-length')) > 0)) {
		throw new Error('The dump is empty or has no Content-Length');
	}
	const stored = await env.BACKUPS.put(key, dump.body);
	if (!stored?.size) throw new Error('R2 did not store the dump');
	return stored.size;
}

export class BackupWorkflow extends WorkflowEntrypoint<Env, BackupParams> {
	async run(event: WorkflowEvent<BackupParams>, step: WorkflowStep) {
		const key = copyKey(new Date(event.payload?.scheduledTime ?? event.timestamp));
		const bookmark = await step.do('start the export', () => startExport(this.env));
		const size = await step.do('store the export', WAIT_FOR_THE_EXPORT, () =>
			storeExport(this.env, bookmark, key)
		);
		const deleted = await step.do('delete old copies', () =>
			deleteOldCopies(this.env.BACKUPS, key)
		);
		return { key, size, deleted };
	}
}

async function startScheduledBackup(
	backups: Workflow<BackupParams>,
	scheduledTime: number
): Promise<void> {
	const moment = new Date(scheduledTime).toISOString().replaceAll(/[:.]/g, '-');
	try {
		await backups.create({ id: `scheduled-${moment}`, params: { scheduledTime } });
	} catch (error) {
		if (!(error instanceof Error) || !error.message.includes(INSTANCE_ALREADY_EXISTS)) throw error;
	}
}

export default {
	async scheduled({ scheduledTime }, _env, context) {
		await startScheduledBackup(context.exports.BackupWorkflow, scheduledTime);
	}
} satisfies ExportedHandler<Env>;
