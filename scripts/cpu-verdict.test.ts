import { describe, expect, it } from 'vitest';
import {
	gateOf,
	judge,
	NO_VERDICT,
	P99_CPU_LIMIT_MS,
	parseAnalytics,
	PASS,
	reportOf,
	type Row,
	type Sent
} from './cpu-verdict.ts';

const FAIL = 'FAIL';
const SENT = 500;
const LIMIT_US = P99_CPU_LIMIT_MS * 1000;
const FAST_US = 3000;
const LAST_WITHIN_P99 = 5;

function operation(changes: Partial<Sent> = {}): Sent {
	return {
		name: 'sign-in',
		sent: SENT,
		answered: SENT,
		start: new Date('2026-01-01T00:00:00Z'),
		end: new Date('2026-01-01T00:05:00Z'),
		...changes
	};
}

function row(changes: Partial<Row> = {}): Row {
	return { requests: 1, sampleInterval: 1, cpuUs: FAST_US, status: 'success', ...changes };
}

function rows(length: number, changes: Partial<Row> = {}): Row[] {
	return Array.from({ length }, () => row(changes));
}

function withOne(changes: Partial<Row>): Row[] {
	return [...rows(SENT - 1), row(changes)];
}

describe('judge', () => {
	it('passes when every request is answered, recorded and within the limit', () => {
		expect(judge(operation(), rows(SENT, { cpuUs: LIMIT_US }))).toMatchObject({
			verdict: PASS,
			reasons: [],
			recorded: SENT,
			unrecorded: 0,
			p99Us: LIMIT_US
		});
	});

	it.each([
		[
			'an unexpected answer',
			operation({ answered: SENT - 1 }),
			rows(SENT),
			'only 499 of 500 requests got the expected answer'
		],
		[
			'exceededResources',
			operation(),
			withOne({ status: 'exceededResources' }),
			'1 invocations exceeded the CPU limit'
		],
		[
			'exceededCpu',
			operation(),
			withOne({ status: 'exceededCpu' }),
			'1 invocations exceeded the CPU limit'
		],
		[
			'another error',
			operation(),
			withOne({ status: 'scriptThrewException' }),
			'1 invocations did not succeed'
		],
		['a slow p99', operation(), rows(SENT, { cpuUs: LIMIT_US + 1 }), 'CPU p99 above 8 ms']
	])('fails on %s', (_case, sent, recorded, reason) => {
		expect(judge(sent, recorded)).toMatchObject({ verdict: FAIL, reasons: [reason] });
	});

	it('still passes with 5 of 500 requests unrecorded', () => {
		expect(judge(operation(), rows(SENT - LAST_WITHIN_P99))).toMatchObject({
			verdict: PASS,
			unrecorded: LAST_WITHIN_P99,
			p99Us: FAST_US
		});
	});

	it('gives no verdict with 6 of 500 requests unrecorded', () => {
		expect(judge(operation(), rows(SENT - LAST_WITHIN_P99 - 1))).toMatchObject({
			verdict: NO_VERDICT,
			p99Us: Number.POSITIVE_INFINITY,
			reasons: ['p99 is unbounded: 6 of 500 requests were not recorded and count as the slowest']
		});
	});

	it.each([
		[
			'a row for two requests',
			withOne({ requests: 2 }),
			'other traffic: 1 rows do not stand for exactly one request'
		],
		[
			'a row without a request count',
			withOne({ requests: Number.NaN }),
			'other traffic: 1 rows do not stand for exactly one request'
		],
		['more rows than requests', rows(SENT + 1), 'other traffic: 501 rows for 500 requests sent']
	])('gives no verdict on %s', (_case, recorded, reason) => {
		expect(judge(operation(), recorded)).toMatchObject({
			verdict: NO_VERDICT,
			reasons: [reason]
		});
	});

	it('takes a sampled row that stands for one request', () => {
		const sampled = withOne({ requests: 10, sampleInterval: 10 });

		expect(judge(operation(), sampled)).toMatchObject({ verdict: PASS, reasons: [] });
	});

	it('gives no verdict when no analytics query was answered', () => {
		const judgement = judge(operation({ answered: 0 }), undefined);

		expect(judgement.verdict).toBe(NO_VERDICT);
		expect(judgement.reasons).toContain('no analytics query was answered');
	});
});

describe('gateOf', () => {
	it.each([
		[[PASS, PASS], PASS],
		[[PASS, NO_VERDICT], NO_VERDICT],
		[[NO_VERDICT, FAIL, PASS], FAIL]
	] as const)('answers for %j with %s', (verdicts, gate) => {
		expect(gateOf([...verdicts])).toBe(gate);
	});
});

describe('parseAnalytics', () => {
	const answerWith = (answered: object[]) => ({
		data: { viewer: { accounts: [{ workersInvocationsAdaptive: answered }] } }
	});

	it('reads one row for each invocation group', () => {
		const answered = {
			sum: { requests: 1 },
			avg: { sampleInterval: 1 },
			quantiles: { cpuTimeP99: FAST_US },
			dimensions: { status: 'success' }
		};

		expect(parseAnalytics(answerWith([answered]))).toEqual([row()]);
	});

	it('counts a row with missing values against the gate', () => {
		expect(parseAnalytics(answerWith([{}]))).toEqual([
			{
				requests: Number.NaN,
				sampleInterval: Number.NaN,
				cpuUs: Number.POSITIVE_INFINITY,
				status: ''
			}
		]);
	});

	it.each([
		[{ errors: [{ message: 'first' }, { message: 'second' }] }, 'first; second'],
		[{ data: null }, 'No account answered'],
		[{ data: { viewer: { accounts: [] } } }, 'No account answered']
	])('refuses the answer %j', (answer, reason) => {
		expect(() => parseAnalytics(answer)).toThrow(reason);
	});
});

describe('reportOf', () => {
	it('says what was measured and why it did not pass', () => {
		const sent = operation();
		const report = reportOf(sent, judge(sent, rows(SENT - LAST_WITHIN_P99 - 1)));

		expect(report).toContain('sign-in: 500 sent, 500 answered as expected');
		expect(report).toContain('analytics: 494 recorded, 6 unrecorded');
		expect(report).toContain('CPU p99, unrecorded as slowest: unbounded, limit 8 ms');
		expect(report).toContain(`${NO_VERDICT}: p99 is unbounded`);
	});

	it('says so when nothing was recorded', () => {
		const sent = operation();

		expect(reportOf(sent, judge(sent, []))).toContain('slowest not recorded');
	});
});
