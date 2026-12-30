import { NO_VERDICT, PASS, type Row, type Sent, type Verdict } from './cpu-verdict.ts';

export const FILE_REQUESTS = 100;

const MINIMUM_RECORDED = 95;
const FILE_CPU_LIMIT_MS = 8;
const MAXIMUM_ABOVE_LIMIT = 2;
const MICROSECONDS_PER_MS = 1000;
const P50_PERCENT = 50;
const P99_PERCENT = 99;
const WHOLE_PERCENT = 100;
const ROUNDING_TOLERANCE = 1e-9;
const FAIL = 'FAIL';
const SUCCESS_STATUS = 'success';
const ABANDONED_STATUS = 'clientDisconnected';
const CPU_ERROR_STATUSES = new Set(['exceededResources', 'exceededCpu']);

export type FileSent = Sent & { timedOut: number };
export type FileJudgement = ReturnType<typeof judgeFiles>;

type Check = [boolean, string];

function reasonsFrom(checks: Check[]): string[] {
	return checks.filter(([isProblem]) => isProblem).map(([, reason]) => reason);
}

function nearestRank(ascending: number[], percent: number): number {
	const rank = Math.ceil((percent * ascending.length) / WHOLE_PERCENT);
	return ascending[rank - 1] ?? Number.NaN;
}

function summaryOf(rows: Row[]) {
	const times = rows.map((row) => row.cpuUs).sort((left, right) => left - right);
	const limitUs = FILE_CPU_LIMIT_MS * MICROSECONDS_PER_MS;
	return {
		recorded: times.length,
		p50Us: nearestRank(times, P50_PERCENT),
		p99Us: nearestRank(times, P99_PERCENT),
		slowestUs: times.at(-1) ?? Number.NaN,
		aboveLimit: times.filter((time) => time > limitUs).length
	};
}

function isOneRequest({ requests, sampleInterval }: Row): boolean {
	return Math.abs(requests / sampleInterval - 1) <= ROUNDING_TOLERANCE;
}

function invalidities(sent: number, rows: Row[] | undefined): string[] {
	if (!rows) return ['no analytics query was answered'];
	const shared = rows.filter((row) => !isOneRequest(row)).length;
	return reasonsFrom([
		[sent !== FILE_REQUESTS, `${sent} requests sent, the rule is for ${FILE_REQUESTS}`],
		[shared > 0, `other traffic: ${shared} rows do not stand for exactly one request`],
		[rows.length > sent, `other traffic: ${rows.length} rows for ${sent} requests sent`]
	]);
}

function failures({ sent, answered, timedOut }: FileSent, rows: Row[]): string[] {
	const wrong = sent - answered - timedOut;
	const statuses = rows.map((row) => row.status).filter((status) => status !== SUCCESS_STATUS);
	const stopped = statuses.filter((status) => CPU_ERROR_STATUSES.has(status)).length;
	const abandoned = statuses.filter((status) => status === ABANDONED_STATUS).length;
	const others = statuses.length - stopped - Math.min(abandoned, timedOut);
	const { aboveLimit } = summaryOf(rows);
	return reasonsFrom([
		[wrong > 0, `${wrong} of ${sent} requests did not get the expected answer`],
		[stopped > 0, `${stopped} invocations were stopped by Cloudflare for their resources`],
		[others > 0, `${others} invocations did not succeed`],
		[
			aboveLimit > MAXIMUM_ABOVE_LIMIT,
			`${aboveLimit} recorded above ${FILE_CPU_LIMIT_MS} ms, at most ${MAXIMUM_ABOVE_LIMIT} allowed`
		]
	]);
}

function gaps({ timedOut }: FileSent, rows: Row[] | undefined): string[] {
	if (!rows) return [];
	return reasonsFrom([
		[timedOut > 0, `${timedOut} requests took longer than the script waits`],
		[
			rows.length < MINIMUM_RECORDED,
			`only ${rows.length} recorded, at least ${MINIMUM_RECORDED} are needed`
		]
	]);
}

function verdictOf(invalid: string[], failed: string[], missing: string[]): Verdict {
	if (invalid.length > 0) return NO_VERDICT;
	if (failed.length > 0) return FAIL;
	return missing.length > 0 ? NO_VERDICT : PASS;
}

export function judgeFiles(operation: FileSent, rows: Row[] | undefined) {
	const invalid = invalidities(operation.sent, rows);
	const failed = failures(operation, rows ?? []);
	const missing = gaps(operation, rows);
	return {
		...summaryOf(rows ?? []),
		reasons: [...invalid, ...failed, ...missing],
		verdict: verdictOf(invalid, failed, missing)
	};
}

function cpuTime(microseconds: number): string {
	if (Number.isNaN(microseconds)) return 'not recorded';
	if (!Number.isFinite(microseconds)) return 'unknown';
	return `${(microseconds / MICROSECONDS_PER_MS).toFixed(2)} ms`;
}

export function fileReportOf(operation: FileSent, judgement: FileJudgement): string {
	const { name, sent, answered, timedOut, start, end } = operation;
	const { recorded, p50Us, p99Us, slowestUs, aboveLimit, verdict, reasons } = judgement;
	const why = reasons.length > 0 ? `: ${reasons.join('; ')}` : '';
	return [
		`${name}: ${sent} sent, ${answered} answered as expected, ${timedOut} given up on`,
		`  window ${start.toISOString()} to ${end.toISOString()}`,
		`  analytics: ${recorded} recorded, at least ${MINIMUM_RECORDED} needed`,
		`  recorded CPU: p50 ${cpuTime(p50Us)}, p99 ${cpuTime(p99Us)}, slowest ${cpuTime(slowestUs)}`,
		`  recorded above ${FILE_CPU_LIMIT_MS} ms: ${aboveLimit}, at most ${MAXIMUM_ABOVE_LIMIT} allowed`,
		`  ${verdict}${why}`
	].join('\n');
}
