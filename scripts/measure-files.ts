import { randomFillSync } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { BYTES_PER_GB, BYTES_PER_MB, MAXIMUM_FILE_BYTES } from '../src/lib/file-rules.ts';
import { derivePasswordKey } from '../src/lib/password-key.ts';
import { gateOf, NO_VERDICT, PASS, type Verdict } from './cpu-verdict.ts';
import { FILE_REQUESTS, fileReportOf, judgeFiles, type FileSent } from './file-cpu-verdict.ts';
import {
	guardedFetch,
	JSON_TYPE,
	messageOf,
	MINUTE_MS,
	readAccess,
	readAnalytics,
	readTarget,
	REQUEST_INTERVAL_MS,
	sendInOwnWindow,
	signIn,
	UsageError,
	waitForAnalytics,
	waitingMsOf,
	WINDOW_MARGIN_MS
} from './measure-cpu.ts';

const MAXIMUM_MEGABYTES = MAXIMUM_FILE_BYTES.lecturer / BYTES_PER_MB;
const WHOLE_NUMBER = /^\d+$/;
const FILE_TIMEOUT_MS = 5 * MINUTE_MS;
const ASSUMED_BITS_PER_SECOND = 10 * BYTES_PER_MB;
const BITS_PER_BYTE = 8;
const SECOND_MS = 1000;
const PROGRESS_EVERY = 10;
const OPERATION_COUNT = 2;
const OK = 200;
const CREATED = 201;
const NO_CONTENT = 204;
const EXCERPT_LENGTH = 200;
const PDF_TYPE = 'application/pdf';
const PDF_HEADER = '%PDF-1.7\n';
const MATERIAL_TITLE = 'CPU measurement';
const SECTION_ID = /^[\w-]+$/;
const TIMEOUT_ERRORS = new Set([
	'TimeoutError',
	'ConnectTimeoutError',
	'HeadersTimeoutError',
	'BodyTimeoutError'
]);
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const USAGE = `Measures the CPU time of file upload and download on a deployed Worker.
  MEASURE_PASSWORD=... CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \\
    node scripts/measure-files.ts --origin https://<address> --worker <name> \\
    --username <lecturer username> --section <section id>
  --megabytes <n>  Size of every file, 1 to ${MAXIMUM_MEGABYTES}, ${MAXIMUM_MEGABYTES} when left out`;

type Settings = ReturnType<typeof readSettings>;
type Run = { origin: string; sectionUrl: string; cookie: string; file: Uint8Array<ArrayBuffer> };

function readArguments(argv: string[]) {
	try {
		return parseArgs({
			args: argv,
			options: {
				origin: { type: 'string' },
				worker: { type: 'string' },
				username: { type: 'string' },
				section: { type: 'string' },
				megabytes: { type: 'string', default: String(MAXIMUM_MEGABYTES) }
			}
		}).values;
	} catch (error) {
		throw new UsageError('Unknown or incomplete argument', { cause: error });
	}
}

function fileBytesOf(value: string): number {
	const megabytes = WHOLE_NUMBER.test(value) ? Number(value) : 0;
	if (megabytes < 1 || megabytes > MAXIMUM_MEGABYTES) {
		throw new UsageError(`--megabytes must be a whole number from 1 to ${MAXIMUM_MEGABYTES}`);
	}
	return megabytes * BYTES_PER_MB;
}

export function readSettings(argv: string[], env: NodeJS.ProcessEnv) {
	const values = readArguments(argv);
	const target = readTarget(values);
	const sectionId = values.section ?? '';
	if (!SECTION_ID.test(sectionId)) throw new UsageError('--section must be a section id');
	const fileBytes = fileBytesOf(values.megabytes);
	return { ...target, sectionId, fileBytes, ...readAccess(values.worker, env) };
}

function estimate(fileBytes: number): string {
	const gigabytes = (FILE_REQUESTS * fileBytes) / BYTES_PER_GB;
	const transferMs = ((fileBytes * BITS_PER_BYTE) / ASSUMED_BITS_PER_SECOND) * SECOND_MS;
	const eachMs = Math.max(REQUEST_INTERVAL_MS, transferMs);
	const sending = Math.ceil((OPERATION_COUNT * FILE_REQUESTS * eachMs) / MINUTE_MS);
	const waiting = Math.ceil(waitingMsOf(OPERATION_COUNT) / MINUTE_MS);
	return [
		`${FILE_REQUESTS} uploads and ${FILE_REQUESTS} downloads of ${fileBytes} bytes: about ${gigabytes} GB up and ${gigabytes} GB down.`,
		`At ${ASSUMED_BITS_PER_SECOND / BYTES_PER_MB} Mbit/s each way, sending takes about ${sending} minutes, and the window and analytics waits add at most ${waiting}. A slower connection takes longer.`
	].join('\n');
}

function sampleFile(fileBytes: number): Uint8Array<ArrayBuffer> {
	const file = randomFillSync(new Uint8Array(fileBytes));
	file.set(new TextEncoder().encode(PDF_HEADER));
	return file;
}

async function unexpected(what: string, response: Response): Promise<Error> {
	const excerpt = (await response.text()).slice(0, EXCERPT_LENGTH).replace(/[\n\r]/g, ' ');
	return new Error(`${what} answered HTTP ${response.status}: ${excerpt}`);
}

async function openRun(settings: Settings): Promise<Run> {
	await readAnalytics(settings, new Date(Date.now() - MINUTE_MS), new Date());
	const passwordKey = await derivePasswordKey(settings.password, settings.username);
	const cookie = await signIn(settings, passwordKey);
	if (!cookie) throw new Error('The sign-in was refused, so nothing was sent');
	const { origin, sectionId } = settings;
	const sectionUrl = `${origin}/api/sections/${sectionId}`;
	const materials = await guardedFetch(`${sectionUrl}/materials`, { headers: { cookie } });
	if (materials.status !== OK) throw await unexpected('The material list', materials);
	await materials.arrayBuffer();
	return { origin, sectionUrl, cookie, file: sampleFile(settings.fileBytes) };
}

async function uploadFile(run: Run, stored: Set<string>): Promise<void> {
	const { origin, sectionUrl, cookie, file } = run;
	const response = await guardedFetch(
		`${sectionUrl}/files?name=cpu-measurement.pdf`,
		{ method: 'POST', headers: { cookie, origin, 'content-type': PDF_TYPE }, body: file },
		FILE_TIMEOUT_MS
	);
	if (response.status !== CREATED) throw await unexpected('An upload', response);
	const answer = await response.json<{ file: { id: string; sizeBytes: number } }>();
	stored.add(answer.file.id);
	if (answer.file.sizeBytes !== file.length) {
		throw new Error(`An upload was stored with ${answer.file.sizeBytes} bytes`);
	}
}

async function downloadFile({ cookie, file }: Run, url: string): Promise<void> {
	const response = await guardedFetch(url, { headers: { cookie } }, FILE_TIMEOUT_MS);
	if (response.status !== OK) throw await unexpected('A download', response);
	let received = 0;
	for await (const chunk of response.body ?? []) received += (chunk as Uint8Array).byteLength;
	if (received !== file.length) throw new Error(`A download ended after ${received} bytes`);
}

function isTimeout(error: unknown): boolean {
	if (!(error instanceof Error)) return false;
	return TIMEOUT_ERRORS.has(error.name) || isTimeout(error.cause);
}

async function measuredWindow(
	previousEnd: number,
	name: string,
	request: () => Promise<void>
): Promise<FileSent> {
	let started = 0;
	let timedOut = 0;
	const send = async () => {
		started += 1;
		if (started % PROGRESS_EVERY === 0) console.log(`${name}: ${started} of ${FILE_REQUESTS}`);
		try {
			await request();
			return true;
		} catch (error) {
			if (isTimeout(error)) timedOut += 1;
			throw error;
		}
	};
	const result = await sendInOwnWindow(previousEnd, FILE_REQUESTS, { name, send });
	const span = `${result.start.toISOString()} to ${result.end.toISOString()}`;
	console.log(`${name}: ${result.answered} of ${result.sent} answered, window ${span}`);
	return { ...result, timedOut };
}

async function removeFiles(run: Run, stored: Set<string>, fileIds: string[]): Promise<void> {
	const { origin, sectionUrl, cookie } = run;
	for (const fileId of fileIds) {
		try {
			const response = await guardedFetch(`${sectionUrl}/files/${fileId}`, {
				method: 'DELETE',
				headers: { cookie, origin }
			});
			if (response.status !== NO_CONTENT) throw await unexpected('A removal', response);
			stored.delete(fileId);
		} catch (error) {
			console.log(messageOf(error));
		}
	}
}

async function createMaterial({ origin, sectionUrl, cookie }: Run, fileId: string): Promise<void> {
	const response = await guardedFetch(`${sectionUrl}/materials`, {
		method: 'POST',
		headers: { cookie, origin, 'content-type': JSON_TYPE },
		body: JSON.stringify({ title: MATERIAL_TITLE, fileId })
	});
	if (response.status !== CREATED) throw await unexpected('The new material', response);
	const { material } = await response.json<{ material: { id: string } }>();
	console.log(`Material ${material.id} keeps file ${fileId}: remove both after the measurement`);
}

async function prepareDownload(run: Run, uploadEnd: Date, stored: Set<string>): Promise<string> {
	await sleep(Math.max(0, uploadEnd.getTime() + WINDOW_MARGIN_MS - Date.now()));
	const [kept, ...spare] = stored;
	if (!kept) throw new Error('No upload gave a file');
	await removeFiles(run, stored, spare);
	await createMaterial(run, kept);
	stored.delete(kept);
	return `${run.sectionUrl}/files/${kept}`;
}

async function sendFiles(run: Run, stored: Set<string>): Promise<FileSent[]> {
	const upload = await measuredWindow(Date.now(), 'upload', () => uploadFile(run, stored));
	const unknown = upload.sent - stored.size;
	if (unknown > 0) {
		console.log(
			`${unknown} uploads gave no file id. A file one of them stored is removed by the app at an upload more than 24 hours later.`
		);
	}
	try {
		const url = await prepareDownload(run, upload.end, stored);
		const previousEnd = upload.end.getTime();
		return [upload, await measuredWindow(previousEnd, 'download', () => downloadFile(run, url))];
	} catch (error) {
		console.log(`download not measured: ${messageOf(error)}`);
		return [upload];
	}
}

async function judgeAll(settings: Settings, results: FileSent[]): Promise<boolean> {
	const { fileBytes } = settings;
	console.log(`File size: ${fileBytes / BYTES_PER_MB} MB (${fileBytes} bytes)`);
	const verdicts: Verdict[] = results.length < OPERATION_COUNT ? [NO_VERDICT] : [];
	for (const result of results) {
		const judgement = judgeFiles(result, await waitForAnalytics(settings, result));
		console.log(fileReportOf(result, judgement));
		verdicts.push(judgement.verdict);
	}
	const gate = gateOf(verdicts);
	console.log(`File CPU gate: ${gate}`);
	return gate === PASS;
}

function leftBehind(stored: Set<string>): string {
	return `Files not removed: ${[...stored].join(', ') || 'none known'}`;
}

export async function measureFiles(
	settings: Settings,
	stored = new Set<string>()
): Promise<boolean> {
	console.log(estimate(settings.fileBytes));
	const run = await openRun(settings);
	let results: FileSent[];
	try {
		results = await sendFiles(run, stored);
	} finally {
		await removeFiles(run, stored, [...stored]);
		if (stored.size > 0) console.log(leftBehind(stored));
	}
	return judgeAll(settings, results);
}

if (import.meta.main) {
	const stored = new Set<string>();
	for (const signal of STOP_SIGNALS) {
		process.once(signal, () => {
			console.error(`Stopped by ${signal}. ${leftBehind(stored)}`);
			console.error('An upload in flight may have stored one more file.');
			process.exit(1);
		});
	}
	try {
		const settings = readSettings(process.argv.slice(2), process.env);
		process.exitCode = (await measureFiles(settings, stored)) ? 0 : 1;
	} catch (error) {
		const message = messageOf(error);
		const isUsage = error instanceof UsageError;
		console.error(isUsage ? `${message}\n\n${USAGE}` : `${message}\nFile CPU gate: ${NO_VERDICT}`);
		process.exitCode = 1;
	}
}
