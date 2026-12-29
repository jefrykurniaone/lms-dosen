import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { derivePasswordKey } from '../src/lib/password-key.ts';
import { isValidUsername, normalizeUsername } from '../src/lib/username.ts';

export const P99_CPU_LIMIT_MS = 8;

const MINIMUM_REQUESTS = 200;
const REQUEST_INTERVAL_MS = 3000;
const MICROSECONDS_PER_MS = 1000;
const MINUTE_MS = 60_000;
const WINDOW_BUCKET_MS = 5 * MINUTE_MS;
const WINDOW_MARGIN_MS = 15_000;
const POLL_INTERVAL_MS = 30_000;
const POLL_DEADLINE_MS = 20 * MINUTE_MS;
const REQUEST_TIMEOUT_MS = 30_000;
const UNSAMPLED_INTERVAL = 1;
const JSON_TYPE = 'application/json';
const ANALYTICS_URL = 'https://api.cloudflare.com/client/v4/graphql';
const SIGN_IN_PATH = '/api/auth/sign-in/username';
const SESSION_PATH = '/api/auth/get-session';
const CPU_ERROR_STATUSES = new Set(['exceededResources', 'exceededCpu']);
const ROWS = 'workersInvocationsAdaptive';
const IN_WINDOW = 'filter: { scriptName: $scriptName, datetime_geq: $start, datetime_leq: $end }';
const ANALYTICS_QUERY = `
query WorkerCpu($accountTag: string!, $scriptName: string!, $start: Time!, $end: Time!) {
	viewer { accounts(filter: { accountTag: $accountTag }) {
		total: ${ROWS}(limit: 1, ${IN_WINDOW}) {
			sum { requests } avg { sampleInterval } quantiles { cpuTimeP50 cpuTimeP99 }
		}
		byStatus: ${ROWS}(limit: 20, ${IN_WINDOW}) { sum { requests } dimensions { status } }
	} }
}`;
const USAGE = `Measures the CPU time of sign-in and session check on a deployed Worker.
  MEASURE_PASSWORD=... CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \\
    node scripts/measure-cpu.ts --origin https://<address> --worker <name> --username <username>
  --requests <n>  Requests per operation, ${MINIMUM_REQUESTS} or more`;
const NOTHING_COUNTED = {
	counted: 0,
	succeeded: 0,
	cpuExceeded: 0,
	sampleInterval: UNSAMPLED_INTERVAL,
	p50Us: Number.NaN,
	p99Us: Number.NaN
};

export class UsageError extends Error {}
type Settings = ReturnType<typeof readSettings>;
type Analytics = typeof NOTHING_COUNTED;
type Operation = { name: string; send: () => Promise<boolean> };
type Sent = { name: string; sent: number; answered: number; start: Date; end: Date };
type Measurement = Sent & { analytics: Analytics };

type Row = {
	sum?: { requests?: number };
	avg?: { sampleInterval?: number };
	quantiles?: { cpuTimeP50?: number; cpuTimeP99?: number };
	dimensions?: { status?: string };
};

type Answer = {
	data?: { viewer?: { accounts?: { total: Row[]; byStatus: Row[] }[] } } | null;
	errors?: { message: string }[] | null;
};

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function requestsWith(rows: Row[], isWanted: (status: string) => boolean): number {
	return rows
		.filter((row) => isWanted(row.dimensions?.status ?? ''))
		.reduce((sum, row) => sum + (row.sum?.requests ?? 0), 0);
}

export function parseAnalytics(answer: Answer): Analytics {
	if (answer.errors?.length) {
		const reasons = answer.errors.map((error) => error.message).join('; ');
		throw new Error(`Analytics refused the query: ${reasons}`);
	}
	const account = answer.data?.viewer?.accounts?.[0];
	if (!account) throw new Error('No account answered: check CLOUDFLARE_ACCOUNT_ID and the token');
	const [total] = account.total;
	if (!total) return NOTHING_COUNTED;
	return {
		counted: total.sum?.requests ?? 0,
		succeeded: requestsWith(account.byStatus, (status) => status === 'success'),
		cpuExceeded: requestsWith(account.byStatus, (status) => CPU_ERROR_STATUSES.has(status)),
		sampleInterval: Number(total.avg?.sampleInterval),
		p50Us: Number(total.quantiles?.cpuTimeP50),
		p99Us: Number(total.quantiles?.cpuTimeP99)
	};
}

export function problemsOf({ sent, answered, analytics }: Measurement): string[] {
	const { counted, succeeded, cpuExceeded, sampleInterval, p99Us } = analytics;
	const checks: [boolean, string][] = [
		[answered < sent, `only ${answered} of ${sent} requests got the expected answer`],
		[counted < sent, `incomplete metrics: analytics counted ${counted} of ${sent}`],
		[counted > sent, `${counted} counted for ${sent} sent: other traffic or sampling`],
		[sampleInterval !== UNSAMPLED_INTERVAL, `sampled window, interval ${sampleInterval}`],
		[succeeded < sent, `analytics shows ${succeeded} successful invocations of ${sent}`],
		[cpuExceeded > 0, `${cpuExceeded} invocations exceeded the CPU limit`],
		[!(p99Us > 0), 'no CPU p99 was reported'],
		[p99Us > P99_CPU_LIMIT_MS * MICROSECONDS_PER_MS, `CPU p99 above ${P99_CPU_LIMIT_MS} ms`]
	];
	return checks.filter(([isProblem]) => isProblem).map(([, problem]) => problem);
}

function cpuTime(microseconds: number): string {
	if (!Number.isFinite(microseconds)) return 'not reported';
	return `${(microseconds / MICROSECONDS_PER_MS).toFixed(2)} ms (${microseconds} us)`;
}

function reportOf(measurement: Measurement): string {
	const { name, sent, answered, start, end, analytics } = measurement;
	const { counted, succeeded, cpuExceeded, sampleInterval, p50Us, p99Us } = analytics;
	const problems = problemsOf(measurement);
	return [
		`${name}: ${sent} sent, ${answered} answered as expected`,
		`  window ${start.toISOString()} to ${end.toISOString()}`,
		`  analytics: ${counted} invocations, ${succeeded} successful, ${cpuExceeded} exceeded CPU, sample interval ${sampleInterval}`,
		`  CPU p50 ${cpuTime(p50Us)}, p99 ${cpuTime(p99Us)}, limit ${P99_CPU_LIMIT_MS} ms`,
		`  ${problems.length === 0 ? 'PASS' : `FAIL: ${problems.join('; ')}`}`
	].join('\n');
}

function guardedFetch(url: string, init: RequestInit): Promise<Response> {
	const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
	return fetch(url, { ...init, redirect: 'error', signal }).catch((error: unknown) => {
		throw new Error(`No answer from ${url}: ${messageOf(error)}`, { cause: error });
	});
}

async function readAnalytics(settings: Settings, start: Date, end: Date): Promise<Analytics> {
	const { accountId: accountTag, apiToken, workerName: scriptName } = settings;
	const variables = { accountTag, scriptName, start, end };
	const response = await guardedFetch(ANALYTICS_URL, {
		method: 'POST',
		headers: { authorization: `Bearer ${apiToken}`, 'content-type': JSON_TYPE },
		body: JSON.stringify({ query: ANALYTICS_QUERY, variables })
	});
	try {
		return parseAnalytics(await response.json());
	} catch (error) {
		const failure = `Analytics query, HTTP ${response.status}: ${messageOf(error)}`;
		throw new Error(failure, { cause: error });
	}
}

async function waitForAnalytics(settings: Settings, { start, end, sent }: Sent) {
	const deadline = Date.now() + POLL_DEADLINE_MS;
	let latest = NOTHING_COUNTED;
	for (;;) {
		try {
			latest = await readAnalytics(settings, start, end);
		} catch (error) {
			console.log(`${messageOf(error)}. Trying again.`);
		}
		if (latest.counted >= sent || Date.now() >= deadline) return latest;
		console.log(`analytics has ${latest.counted} of ${sent} requests, waiting`);
		await sleep(POLL_INTERVAL_MS);
	}
}

async function signIn({ origin, username }: Settings, passwordKey: string): Promise<string> {
	const response = await guardedFetch(`${origin}${SIGN_IN_PATH}`, {
		method: 'POST',
		headers: { 'content-type': JSON_TYPE },
		body: JSON.stringify({ username, passwordKey })
	});
	await response.arrayBuffer();
	if (!response.ok) return '';
	const cookies = response.headers.getSetCookie();
	return cookies.map((cookie) => cookie.split(';', 1)[0]).join('; ');
}

async function hasSession({ origin }: Settings, cookie: string): Promise<boolean> {
	const response = await guardedFetch(`${origin}${SESSION_PATH}`, { headers: { cookie } });
	const body = await response.json<{ user?: unknown }>();
	return response.ok && Boolean(body.user);
}

async function sendPaced(total: number, send: Operation['send']): Promise<number> {
	let answered = 0;
	let hasLoggedFailure = false;
	for (let index = 0; index < total; index += 1) {
		const nextStart = Date.now() + REQUEST_INTERVAL_MS;
		try {
			if (await send()) answered += 1;
		} catch (error) {
			if (!hasLoggedFailure) console.log(`a request failed: ${messageOf(error)}`);
			hasLoggedFailure = true;
		}
		await sleep(Math.max(0, nextStart - Date.now()));
	}
	return answered;
}

function durationOf(operations: number, requests: number): string {
	const sending = (operations * requests * REQUEST_INTERVAL_MS) / MINUTE_MS;
	const waiting = operations * (WINDOW_BUCKET_MS + WINDOW_MARGIN_MS + POLL_DEADLINE_MS);
	return `Sending takes ${sending} minutes. With the window and analytics waits, at most ${Math.ceil(sending + waiting / MINUTE_MS)} minutes.`;
}

async function sendInOwnWindow(previousEnd: number, sent: number, { name, send }: Operation) {
	const earliest = Math.max(Date.now() + WINDOW_MARGIN_MS, previousEnd);
	const start = (Math.floor(earliest / WINDOW_BUCKET_MS) + 1) * WINDOW_BUCKET_MS;
	console.log(`${name}: waiting until ${new Date(start + WINDOW_MARGIN_MS).toISOString()}`);
	await sleep(start + WINDOW_MARGIN_MS - Date.now());
	const answered = await sendPaced(sent, send);
	const end = Math.ceil((Date.now() + WINDOW_MARGIN_MS) / MINUTE_MS) * MINUTE_MS;
	return { name, sent, answered, start: new Date(start), end: new Date(end) };
}

async function sendOperations(settings: Settings): Promise<Sent[]> {
	const passwordKey = await derivePasswordKey(settings.password, settings.username);
	const cookie = await signIn(settings, passwordKey);
	if (!cookie) throw new Error('The first sign-in was refused, so nothing was measured');
	const operations: Operation[] = [
		{ name: 'sign-in', send: async () => Boolean(await signIn(settings, passwordKey)) },
		{ name: 'session check', send: () => hasSession(settings, cookie) }
	];
	console.log(durationOf(operations.length, settings.requests));
	const results: Sent[] = [];
	let previousEnd = Date.now();
	for (const operation of operations) {
		const result = await sendInOwnWindow(previousEnd, settings.requests, operation);
		previousEnd = result.end.getTime();
		results.push(result);
	}
	return results;
}

async function measureCpu(settings: Settings): Promise<boolean> {
	await readAnalytics(settings, new Date(Date.now() - MINUTE_MS), new Date());
	let isPass = true;
	for (const result of await sendOperations(settings)) {
		const measurement = { ...result, analytics: await waitForAnalytics(settings, result) };
		console.log(reportOf(measurement));
		isPass &&= problemsOf(measurement).length === 0;
	}
	console.log(isPass ? 'CPU gate: PASS' : 'CPU gate: FAIL');
	return isPass;
}

function readArguments(argv: string[]) {
	try {
		return parseArgs({
			args: argv,
			options: {
				origin: { type: 'string' },
				worker: { type: 'string' },
				username: { type: 'string' },
				requests: { type: 'string', default: String(MINIMUM_REQUESTS) }
			}
		}).values;
	} catch (error) {
		throw new UsageError('Unknown or incomplete argument', { cause: error });
	}
}

function required(value: string | undefined, name: string): string {
	if (!value) throw new UsageError(`${name} is required`);
	return value;
}

export function readSettings(argv: string[], env: NodeJS.ProcessEnv) {
	const values = readArguments(argv);
	const origin = required(values.origin, '--origin');
	if (!URL.canParse(origin) || new URL(origin).protocol !== 'https:') {
		throw new UsageError('--origin must be an https:// address');
	}
	const username = normalizeUsername(required(values.username, '--username'));
	if (!isValidUsername(username)) throw new UsageError('--username is not a valid username');
	const requests = Number(values.requests);
	if (!Number.isInteger(requests) || requests < MINIMUM_REQUESTS) {
		throw new UsageError(`--requests must be a whole number, ${MINIMUM_REQUESTS} or more`);
	}
	return {
		origin: new URL(origin).origin,
		workerName: required(values.worker, '--worker'),
		username,
		requests,
		password: required(env.MEASURE_PASSWORD, 'MEASURE_PASSWORD'),
		apiToken: required(env.CLOUDFLARE_API_TOKEN, 'CLOUDFLARE_API_TOKEN'),
		accountId: required(env.CLOUDFLARE_ACCOUNT_ID, 'CLOUDFLARE_ACCOUNT_ID')
	};
}

if (import.meta.main) {
	try {
		const settings = readSettings(process.argv.slice(2), process.env);
		process.exitCode = (await measureCpu(settings)) ? 0 : 1;
	} catch (error) {
		const message = messageOf(error);
		console.error(error instanceof UsageError ? `${message}\n\n${USAGE}` : message);
		process.exitCode = 1;
	}
}
