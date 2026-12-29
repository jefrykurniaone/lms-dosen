export const P99_CPU_LIMIT_MS = 8;
export const PASS = 'PASS';
export const NO_VERDICT = 'NO VERDICT';
const FAIL = 'FAIL';

const HIGH_CPU_MS = 10;
const P50_PERCENT = 50;
const P99_PERCENT = 99;
const WHOLE_PERCENT = 100;
const MICROSECONDS_PER_MS = 1000;
const ROUNDING_TOLERANCE = 1e-9;
const SUCCESS_STATUS = 'success';
const CPU_ERROR_STATUSES = new Set(['exceededResources', 'exceededCpu']);

export const ANALYTICS_QUERY = `
query WorkerCpu($accountTag: string!, $scriptName: string!, $start: Time!, $end: Time!) {
	viewer { accounts(filter: { accountTag: $accountTag }) {
		workersInvocationsAdaptive(
			limit: 10000
			orderBy: [datetime_ASC]
			filter: { scriptName: $scriptName, datetime_geq: $start, datetime_leq: $end }
		) {
			sum { requests } avg { sampleInterval } quantiles { cpuTimeP50 cpuTimeP99 }
			dimensions { datetime status }
		}
	} }
}`;

export type Row = { requests: number; sampleInterval: number; cpuUs: number; status: string };
export type Sent = { name: string; sent: number; answered: number; start: Date; end: Date };
export type Verdict = typeof PASS | typeof FAIL | typeof NO_VERDICT;
export type Judgement = ReturnType<typeof judge>;

type AnswerRow = {
	sum?: { requests?: number };
	avg?: { sampleInterval?: number };
	quantiles?: { cpuTimeP99?: number };
	dimensions?: { status?: string };
};

type Answer = {
	data?: { viewer?: { accounts?: { workersInvocationsAdaptive: AnswerRow[] }[] } } | null;
	errors?: { message: string }[] | null;
};

type Check = [boolean, string];

export function parseAnalytics(answer: Answer): Row[] {
	if (answer.errors?.length) {
		const reasons = answer.errors.map((error) => error.message).join('; ');
		throw new Error(`Analytics refused the query: ${reasons}`);
	}
	const account = answer.data?.viewer?.accounts?.[0];
	if (!account) throw new Error('No account answered: check CLOUDFLARE_ACCOUNT_ID and the token');
	return account.workersInvocationsAdaptive.map((row) => ({
		requests: row.sum?.requests ?? Number.NaN,
		sampleInterval: row.avg?.sampleInterval ?? Number.NaN,
		cpuUs: row.quantiles?.cpuTimeP99 ?? Number.POSITIVE_INFINITY,
		status: row.dimensions?.status ?? ''
	}));
}

function nearestRank(ascending: number[], percent: number, size: number): number {
	return ascending[Math.ceil((percent * size) / WHOLE_PERCENT) - 1] ?? Number.NaN;
}

function countAbove(values: number[], milliseconds: number): number {
	return values.filter((value) => value > milliseconds * MICROSECONDS_PER_MS).length;
}

function summaryOf(sent: number, rows: Row[]) {
	const recorded = rows.map((row) => row.cpuUs).sort((left, right) => left - right);
	const unrecorded = Math.max(0, sent - recorded.length);
	const lost = Array<number>(unrecorded).fill(Number.POSITIVE_INFINITY);
	return {
		recorded: recorded.length,
		unrecorded,
		p50Us: nearestRank(recorded, P50_PERCENT, recorded.length),
		p99Us: nearestRank([...recorded, ...lost], P99_PERCENT, sent),
		slowestUs: recorded.at(-1) ?? Number.NaN,
		aboveLimit: countAbove(recorded, P99_CPU_LIMIT_MS),
		aboveHigh: countAbove(recorded, HIGH_CPU_MS)
	};
}

function isOneRequest({ requests, sampleInterval }: Row): boolean {
	return Math.abs(requests / sampleInterval - 1) <= ROUNDING_TOLERANCE;
}

function reasonsFrom(checks: Check[]): string[] {
	return checks.filter(([isProblem]) => isProblem).map(([, reason]) => reason);
}

function invalidities(sent: number, rows: Row[] | undefined): string[] {
	if (!rows) return ['no analytics query was answered'];
	const shared = rows.filter((row) => !isOneRequest(row)).length;
	return reasonsFrom([
		[shared > 0, `other traffic: ${shared} rows do not stand for exactly one request`],
		[rows.length > sent, `other traffic: ${rows.length} rows for ${sent} requests sent`]
	]);
}

function failures({ sent, answered }: Sent, rows: Row[], p99Us: number): string[] {
	const exceeded = rows.filter((row) => CPU_ERROR_STATUSES.has(row.status)).length;
	const others = rows.filter((row) => row.status !== SUCCESS_STATUS).length - exceeded;
	const isAbove = Number.isFinite(p99Us) && p99Us > P99_CPU_LIMIT_MS * MICROSECONDS_PER_MS;
	return reasonsFrom([
		[answered < sent, `only ${answered} of ${sent} requests got the expected answer`],
		[exceeded > 0, `${exceeded} invocations exceeded the CPU limit`],
		[others > 0, `${others} invocations did not succeed`],
		[isAbove, `CPU p99 above ${P99_CPU_LIMIT_MS} ms`]
	]);
}

function verdictOf(invalid: string[], failed: string[], unbounded: string[]): Verdict {
	if (invalid.length > 0) return NO_VERDICT;
	if (failed.length > 0) return FAIL;
	return unbounded.length > 0 ? NO_VERDICT : PASS;
}

export function judge(operation: Sent, rows: Row[] | undefined) {
	const { sent } = operation;
	const summary = summaryOf(sent, rows ?? []);
	const invalid = invalidities(sent, rows);
	const failed = failures(operation, rows ?? [], summary.p99Us);
	const unbounded = reasonsFrom([
		[
			Boolean(rows) && !Number.isFinite(summary.p99Us),
			`p99 is unbounded: ${summary.unrecorded} of ${sent} requests were not recorded and count as the slowest`
		]
	]);
	const reasons = [...invalid, ...failed, ...unbounded];
	return { ...summary, reasons, verdict: verdictOf(invalid, failed, unbounded) };
}

export function gateOf(verdicts: Verdict[]): Verdict {
	if (verdicts.includes(FAIL)) return FAIL;
	return verdicts.includes(NO_VERDICT) ? NO_VERDICT : PASS;
}

function cpuTime(microseconds: number): string {
	if (Number.isNaN(microseconds)) return 'not recorded';
	if (!Number.isFinite(microseconds)) return 'unbounded';
	return `${(microseconds / MICROSECONDS_PER_MS).toFixed(2)} ms (${microseconds} us)`;
}

export function reportOf({ name, sent, answered, start, end }: Sent, judgement: Judgement) {
	const { recorded, unrecorded, p50Us, p99Us, slowestUs, verdict, reasons } = judgement;
	const why = reasons.length > 0 ? `: ${reasons.join('; ')}` : '';
	return [
		`${name}: ${sent} sent, ${answered} answered as expected`,
		`  window ${start.toISOString()} to ${end.toISOString()}`,
		`  analytics: ${recorded} recorded, ${unrecorded} unrecorded`,
		`  recorded CPU: p50 ${cpuTime(p50Us)}, slowest ${cpuTime(slowestUs)}`,
		`  recorded above ${P99_CPU_LIMIT_MS} ms: ${judgement.aboveLimit}, above ${HIGH_CPU_MS} ms: ${judgement.aboveHigh}`,
		`  CPU p99, unrecorded as slowest: ${cpuTime(p99Us)}, limit ${P99_CPU_LIMIT_MS} ms`,
		`  ${verdict}${why}`
	].join('\n');
}
