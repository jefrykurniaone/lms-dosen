import {
	createExecutionContext,
	createScheduledController,
	introspectWorkflowInstance,
	reset
} from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import config from '../cloudflare.config.ts';
import * as worker from './index.ts';
import { copyKey } from './retention.ts';

const EXPORT_URL = `https://api.cloudflare.com/client/v4/accounts/${'0'.repeat(32)}/d1/database/00000000-0000-4000-8000-000000000000/export`;
const SIGNED_URL = 'https://dump.example/backup.sql?signature=not-for-logs';
const TOKEN = 'insecure-test-only-export-token';
const BOOKMARK = 'bookmark-1';
const DUMP = 'CREATE TABLE users (id TEXT);';
const STORE_STEP = 'store the export';
const DELETE_STEP = 'delete old copies';
const PAST_THE_NEXT_SECOND_MS = 1100;
const CRON = '0 19 * * SAT';
const SCHEDULED_AT = new Date('2027-01-02T19:00:00Z');
const SCHEDULED_ID = 'scheduled-2027-01-02T19-00-00-000Z';
const SCHEDULED_KEY = 'd1-2027-01-02T19-00-00Z.sql';
const { BACKUP } = env as Env & { BACKUP: Workflow };

type Answers = { poll?: (() => Response)[]; download?: () => Response };

const exportState =
	(state: Record<string, unknown>, status = 200) =>
	() => {
		const result = { success: true, at_bookmark: BOOKMARK, ...state };
		return Response.json({ success: true, result }, { status });
	};
const ready = exportState({
	status: 'complete',
	result: { filename: 'export.sql', signed_url: SIGNED_URL }
});
const active = exportState({ status: 'active' }, 202);
const failed = exportState({ success: false, status: 'error', error: 'export broke' });
const refused = () =>
	Response.json({ success: false, errors: [{ code: 10000 }], result: null }, { status: 403 });
const dumpOf =
	(content: string, status = 200) =>
	() =>
		new Response(content, { status, headers: { 'content-length': String(content.length) } });
const unreachable = (): Response => {
	throw new TypeError(`Could not connect to ${SIGNED_URL}`);
};

function apiAnswer(init: RequestInit, polls: (() => Response)[]): Response {
	const authorization = new Headers(init.headers).get('authorization');
	if (init.method !== 'POST' || authorization !== `Bearer ${TOKEN}`) return refused();
	const body = JSON.parse(init.body as string) as Record<string, string>;
	if (body.output_format !== 'polling') return refused();
	if (!body.current_bookmark) return active();
	const next = polls.length > 1 ? polls.shift() : polls[0];
	return body.current_bookmark === BOOKMARK ? next!() : refused();
}

function fakeCloudflare({ poll = [ready], download = dumpOf(DUMP) }: Answers = {}) {
	const polls = [...poll];
	const seen = { exportsStarted: 0 };
	vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
		if (input === SIGNED_URL) return Promise.resolve().then(download);
		if (input !== EXPORT_URL) return Promise.reject(new Error('unexpected address'));
		if (!(init!.body as string).includes('current_bookmark')) seen.exportsStarted += 1;
		return Promise.resolve(apiAnswer(init!, polls));
	});
	return seen;
}

const oldKey = (day: number) => copyKey(new Date(Date.UTC(2020, 0, day, 19)));
const oldKeys = (count: number) => Array.from({ length: count }, (_, day) => oldKey(day + 1));

async function storeOldCopies(count: number): Promise<void> {
	await Promise.all(oldKeys(count).map((key) => env.BACKUPS.put(key, 'old dump')));
}

async function storedKeys(): Promise<string[]> {
	return (await env.BACKUPS.list()).objects.map(({ key }) => key);
}

async function watchBackup(id: string) {
	const instance = await introspectWorkflowInstance(BACKUP, id);
	onTestFinished(() => instance.dispose());
	await instance.modify(async (modifier) => {
		await modifier.disableRetryDelays();
	});
	return instance;
}

async function runBackup() {
	const id = crypto.randomUUID();
	const instance = await watchBackup(id);
	await BACKUP.create({ id });
	return instance;
}

const fireSchedule = (context = createExecutionContext()) => {
	const event = createScheduledController({ scheduledTime: SCHEDULED_AT, cron: CRON });
	return worker.default.scheduled(event, env, context);
};

async function finishedBackup() {
	const instance = await runBackup();
	await instance.waitForStatus('complete');
	return (await instance.getOutput()) as { key: string; size: number; deleted: string[] };
}

beforeEach(async () => {
	await reset();
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('the weekly backup', () => {
	it('stores the dump and deletes exactly the oldest copy when it is the ninth', async () => {
		await storeOldCopies(8);
		fakeCloudflare();

		const { key, size, deleted } = await finishedBackup();

		expect(size).toBe(DUMP.length);
		expect(deleted).toEqual([oldKey(1)]);
		expect(await storedKeys()).toEqual([...oldKeys(8).slice(1), key]);
		expect(await (await env.BACKUPS.get(key))!.text()).toBe(DUMP);
	});

	it('waits for an export that is not ready yet', async () => {
		fakeCloudflare({ poll: [active, active, ready] });

		const { key } = await finishedBackup();

		expect(await storedKeys()).toEqual([key]);
	});

	it.each([
		['D1 reports a failed export', { poll: [failed] }],
		['the export never gets ready', { poll: [active] }],
		['the API refuses the token', { poll: [refused] }],
		['the download is refused', { download: dumpOf('denied', 403) }],
		['the download has no answer', { download: unreachable }],
		['the dump is empty', { download: dumpOf('') }],
		['the dump has no length', { download: () => new Response(null) }]
	])('deletes and stores nothing when %s', async (_case, answers: Answers) => {
		await storeOldCopies(10);
		fakeCloudflare(answers);

		const instance = await runBackup();
		await instance.waitForStatus('errored');

		expect(await storedKeys()).toEqual(oldKeys(10));
		expect(JSON.stringify(await instance.getError())).not.toContain('signature');
	});

	it('leaves one new copy when the store step fails after storing', async () => {
		await storeOldCopies(8);
		fakeCloudflare();
		const put = env.BACKUPS.put.bind(env.BACKUPS);
		const spy = vi.spyOn(env.BACKUPS, 'put').mockImplementationOnce(async (...parameters) => {
			await put(...parameters);
			await scheduler.wait(PAST_THE_NEXT_SECOND_MS);
			throw new Error('lost after storing');
		});

		const { key, deleted } = await finishedBackup();

		expect(spy).toHaveBeenCalledTimes(2);
		expect(deleted).toEqual([oldKey(1)]);
		expect(await storedKeys()).toEqual([...oldKeys(8).slice(1), key]);
	});

	it('deletes only the oldest copy when the delete step fails after deleting', async () => {
		await storeOldCopies(8);
		fakeCloudflare();
		const remove = env.BACKUPS.delete.bind(env.BACKUPS);
		const spy = vi.spyOn(env.BACKUPS, 'delete').mockImplementationOnce(async (keys) => {
			await remove(keys);
			throw new Error('lost after deleting');
		});

		const { key } = await finishedBackup();

		expect(spy).toHaveBeenCalledTimes(1);
		expect(await storedKeys()).toEqual([...oldKeys(8).slice(1), key]);
	});

	it('keeps the signed address out of what the steps persist', async () => {
		fakeCloudflare();

		const instance = await runBackup();
		const stored = await instance.waitForStepResult({ name: STORE_STEP });
		const deleted = await instance.waitForStepResult({ name: DELETE_STEP });
		await instance.waitForStatus('complete');

		expect(stored).toBe(DUMP.length);
		expect(JSON.stringify([deleted, await instance.getOutput()])).not.toContain('signature');
	});
});

describe('the weekly schedule', () => {
	it('starts one backup, named and dated after the scheduled time', async () => {
		await storeOldCopies(8);
		const seen = fakeCloudflare();
		const instance = await watchBackup(SCHEDULED_ID);

		await fireSchedule();
		await instance.waitForStatus('complete');

		expect(await instance.getOutput()).toMatchObject({ key: SCHEDULED_KEY });
		expect(await storedKeys()).toEqual([...oldKeys(8).slice(1), SCHEDULED_KEY]);
		expect(seen.exportsStarted).toBe(1);
	});

	it('takes no second backup when the same event is delivered twice', async () => {
		const seen = fakeCloudflare();
		const instance = await watchBackup(SCHEDULED_ID);
		await fireSchedule();
		await instance.waitForStatus('complete');

		await expect(fireSchedule()).resolves.toBeUndefined();

		expect(seen.exportsStarted).toBe(1);
		expect(await storedKeys()).toEqual([SCHEDULED_KEY]);
	});

	it('fails when the backup cannot be created for another reason', async () => {
		const create = () => Promise.reject(new Error('(instance.rate_limited)'));
		const context = { exports: { BackupWorkflow: { create } } } as unknown as ExecutionContext;

		await expect(fireSchedule(context)).rejects.toThrow('(instance.rate_limited)');
	});

	it('names a run started by hand after its own time', async () => {
		fakeCloudflare();

		const before = copyKey(new Date());
		const { key } = await finishedBackup();
		const after = copyKey(new Date());

		expect(key >= before && key <= after).toBe(true);
	});
});

describe('the backup Worker', () => {
	const settingsFor = (mode: string) => config({ mode, isPreview: false }).worker;

	beforeEach(() => {
		vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'a'.repeat(32));
		vi.stubEnv('D1_DATABASE_ID_UJI', '11111111-1111-4111-8111-111111111111');
		vi.stubEnv('D1_DATABASE_ID_PRODUKSI', '22222222-2222-4222-8222-222222222222');
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it('handles the schedule and no request', () => {
		expect(Object.keys(worker).sort()).toEqual(['BackupWorkflow', 'default']);
		expect(Object.keys(worker.default)).toEqual(['scheduled']);
	});

	it.each([
		['uji', 'lms-dosen-backup-uji', '11111111-1111-4111-8111-111111111111'],
		['produksi', 'lms-dosen-backup', '22222222-2222-4222-8222-222222222222']
	])('has no address and runs weekly in mode %s', (mode, name, databaseId) => {
		const settings = settingsFor(mode);

		expect(settings).toMatchObject({ name, workersDev: false, previewUrls: false });
		expect(settings.triggers).toEqual([{ type: 'scheduled', schedule: CRON }]);
		expect(settings).not.toHaveProperty('domains');
		expect(settings.exports.BackupWorkflow).toEqual({ type: 'workflow', name });
		expect(settings.env.BACKUPS).toMatchObject({ name });
		expect(settings.env.DATABASE_ID).toMatchObject({ value: databaseId });
		expect(settings.env.ACCOUNT_ID).toMatchObject({ value: 'a'.repeat(32) });
	});

	it('uses only local resources in a local mode', () => {
		expect(settingsFor('test')).toMatchObject({ name: 'lms-dosen-backup-local' });
	});

	it.each([
		['D1_DATABASE_ID_PRODUKSI', ''],
		['D1_DATABASE_ID_PRODUKSI', '00000000-0000-4000-8000-000000000000'],
		['CLOUDFLARE_ACCOUNT_ID', ''],
		['CLOUDFLARE_ACCOUNT_ID', 'not-an-id']
	])('stops a deployed build when %s is "%s"', (variable, value) => {
		vi.stubEnv(variable, value);

		expect(() => settingsFor('produksi')).toThrow(variable);
	});

	it('stops at a mode it does not know', () => {
		expect(() => settingsFor('staging')).toThrow('Unknown mode "staging"');
	});
});
