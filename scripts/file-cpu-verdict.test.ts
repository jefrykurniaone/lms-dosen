import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Row } from './cpu-verdict.ts';
import { fileReportOf, judgeFiles, type FileSent } from './file-cpu-verdict.ts';
import { measureFiles, readSettings } from './measure-files.ts';

vi.mock('node:timers/promises', () => ({
	setTimeout: (ms: number) => Promise.resolve(void vi.setSystemTime(Date.now() + ms))
}));

const FAIL = 'FAIL';
const PASS = 'PASS';
const NO_VERDICT = 'NO VERDICT';
const FAST_US = 3000;
const LIMIT_US = 8000;
const FILE_BYTES = 25_000_000;
const CHUNK = new Uint8Array(1_000_000);
const ORIGIN = 'https://app.example';
const PASSWORD = 'kata-sandi-contoh';
const TOKEN = 'token-contoh';
const ARGUMENTS = [
	...['--origin', ORIGIN, '--worker', 'contoh'],
	...['--username', 'dosen.contoh', '--section', 'kelas-contoh']
];
const ENVIRONMENT = {
	MEASURE_PASSWORD: PASSWORD,
	CLOUDFLARE_API_TOKEN: TOKEN,
	CLOUDFLARE_ACCOUNT_ID: 'akun-contoh'
};

function operation(changes: Partial<FileSent> = {}): FileSent {
	return {
		name: 'upload',
		sent: 100,
		answered: 100,
		timedOut: 0,
		start: new Date('2026-01-01T00:00:00Z'),
		end: new Date('2026-01-01T00:10:00Z'),
		...changes
	};
}

function rows(length: number, changes: Partial<Row> = {}): Row[] {
	const row = { requests: 1, sampleInterval: 1, cpuUs: FAST_US, status: 'success', ...changes };
	return Array.from({ length }, () => ({ ...row }));
}

function slow(count: number): Row[] {
	return [...rows(100 - count), ...rows(count, { cpuUs: LIMIT_US + 1 })];
}

function withOne(changes: Partial<Row>): Row[] {
	return [...rows(99), ...rows(1, changes)];
}

describe('judgeFiles', () => {
	it.each([
		['all answered and recorded', operation(), rows(100), PASS],
		['every CPU time at 8 ms', operation(), rows(100, { cpuUs: LIMIT_US }), PASS],
		['99 correct answers', operation({ answered: 99 }), rows(100), FAIL],
		['95 recorded', operation(), rows(95), PASS],
		['94 recorded', operation(), rows(94), NO_VERDICT],
		['2 above 8 ms', operation(), slow(2), PASS],
		['3 above 8 ms', operation(), slow(3), FAIL],
		['one over the CPU limit', operation(), withOne({ status: 'exceededCpu' }), FAIL],
		['one over its resources', operation(), withOne({ status: 'exceededResources' }), FAIL],
		['another error', operation(), withOne({ status: 'scriptThrewException' }), FAIL],
		['a disconnect', operation(), withOne({ status: 'clientDisconnected' }), FAIL],
		['two requests in a row', operation(), withOne({ requests: 2 }), NO_VERDICT],
		['more rows than sent', operation(), rows(101), NO_VERDICT],
		['fewer than 100 sent', operation({ sent: 99, answered: 99 }), rows(99), NO_VERDICT],
		['no analytics', operation(), undefined, NO_VERDICT],
		['a failure with 94 recorded', operation({ answered: 99 }), rows(94), FAIL],
		['a request given up on', operation({ answered: 99, timedOut: 1 }), rows(100), NO_VERDICT],
		[
			'its disconnect',
			operation({ answered: 99, timedOut: 1 }),
			withOne({ status: 'clientDisconnected' }),
			NO_VERDICT
		]
	])('decides on %s', (_case, sent, recorded, verdict) => {
		expect(judgeFiles(sent, recorded).verdict).toBe(verdict);
	});

	it('says what was measured and why it did not pass', () => {
		const sent = operation();
		const report = fileReportOf(sent, judgeFiles(sent, rows(94)));

		expect(report).toContain('upload: 100 sent, 100 answered as expected, 0 given up on');
		expect(report).toContain('analytics: 94 recorded, at least 95 needed');
		expect(report).toContain('p50 3.00 ms, p99 3.00 ms, slowest 3.00 ms');
		expect(report).toContain('NO VERDICT: only 94 recorded');
	});
});

describe('readSettings', () => {
	function refusalOf(argv: string[], env: NodeJS.ProcessEnv): string {
		try {
			readSettings(argv, env);
		} catch (error) {
			return (error as Error).message;
		}
		return '';
	}

	it('refuses an address without https', () => {
		const argv = ARGUMENTS.map((value) => (value === ORIGIN ? 'http://app.example' : value));

		expect(refusalOf(argv, ENVIRONMENT)).toBe('--origin must be an https:// address');
	});

	it.each(Object.keys(ENVIRONMENT))('refuses to run without %s', (name) => {
		const message = refusalOf(ARGUMENTS, { ...ENVIRONMENT, [name]: '' });

		expect(message).toBe(`${name} is required`);
	});

	it('does not repeat a token that no header can carry', () => {
		const env = { ...ENVIRONMENT, CLOUDFLARE_API_TOKEN: `${TOKEN}\nlain` };
		const message = refusalOf(ARGUMENTS, env);

		expect(message).toContain('CLOUDFLARE_API_TOKEN');
		expect(message).not.toContain(TOKEN);
	});
});

type Call = { at: number; kind: string };

function fileBody(): ReadableStream<Uint8Array> {
	let left = FILE_BYTES / CHUNK.length;
	return new ReadableStream({
		pull(controller) {
			if (left === 0) return controller.close();
			left -= 1;
			controller.enqueue(CHUNK);
		}
	});
}

function fakeCloud(materialStatus: number) {
	const calls: Call[] = [];
	const windows: { start: number; end: number }[] = [];
	let uploads = 0;
	const inside = ({ start, end }: { start: number; end: number }) =>
		calls.filter(({ at }) => at >= start && at <= end);
	const analytics = (body: string) => {
		const { variables } = JSON.parse(body) as { variables: { start: string; end: string } };
		const window = { start: Date.parse(variables.start), end: Date.parse(variables.end) };
		windows.push(window);
		const recorded = inside(window).map(() => ({
			sum: { requests: 1 },
			avg: { sampleInterval: 1 },
			quantiles: { cpuTimeP99: FAST_US },
			dimensions: { status: 'success' }
		}));
		const account = { workersInvocationsAdaptive: recorded };
		return Response.json({ data: { viewer: { accounts: [account] } } });
	};
	const answer = (method: string, path: string): [string, Response] => {
		if (path.endsWith('sign-in/username')) {
			return ['sign-in', new Response('', { headers: { 'set-cookie': 'sesi=1' } })];
		}
		if (method === 'DELETE') return ['remove', new Response(null, { status: 204 })];
		if (method === 'POST' && path.endsWith('/files')) {
			const file = { id: `file-${(uploads += 1)}`, sizeBytes: FILE_BYTES };
			return ['upload', Response.json({ file }, { status: 201 })];
		}
		if (method === 'POST') {
			const material = { id: 'materi-1' };
			return ['material', Response.json({ material }, { status: materialStatus })];
		}
		if (path.endsWith('/materials')) return ['list', Response.json({ materials: [] })];
		return ['download', new Response(fileBody())];
	};
	const fetcher = (url: string, init: RequestInit = {}) => {
		const { hostname, pathname } = new URL(url);
		if (hostname !== 'app.example') return Promise.resolve(analytics(init.body as string));
		const [kind, response] = answer(init.method ?? 'GET', pathname);
		calls.push({ at: Date.now(), kind });
		return Promise.resolve(response);
	};
	const kinds = (list: Call[]) => list.map(({ kind }) => kind);
	return { calls, windows, inside, kinds, fetcher };
}

describe('measureFiles', () => {
	let printed: string[];

	beforeEach(() => {
		printed = [];
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-01-01T00:01:00Z'));
		vi.spyOn(console, 'log').mockImplementation((line: string) => void printed.push(line));
	});

	async function run(materialStatus: number) {
		const cloud = fakeCloud(materialStatus);
		vi.stubGlobal('fetch', cloud.fetcher);
		const stored = new Set<string>();
		const hasPassed = await measureFiles(readSettings(ARGUMENTS, ENVIRONMENT), stored);
		return { ...cloud, stored, hasPassed, output: printed.join('\n') };
	}

	it('keeps removal and the new material outside both windows', async () => {
		const { calls, windows, inside, kinds, stored, hasPassed, output } = await run(201);
		const [, upload, download] = windows;

		expect(kinds(inside(upload!))).toEqual(Array(100).fill('upload'));
		expect(kinds(inside(download!))).toEqual(Array(100).fill('download'));
		expect(kinds(calls).filter((kind) => kind === 'remove')).toHaveLength(99);
		expect(kinds(calls).filter((kind) => kind === 'material')).toHaveLength(1);
		const starts = inside(upload!).map(({ at }) => at);
		expect(starts.slice(1).every((at, index) => at - starts[index]! >= 3000)).toBe(true);
		expect(stored.size).toBe(0);
		expect(hasPassed).toBe(true);
		expect(output).toContain('about 2.5 GB up and 2.5 GB down');
		expect(output).not.toContain(PASSWORD);
		expect(output).not.toContain(TOKEN);
	});

	it('removes every upload and still judges it when no material is made', async () => {
		const { kinds, calls, stored, hasPassed, output } = await run(500);

		expect(kinds(calls).filter((kind) => kind === 'remove')).toHaveLength(100);
		expect(kinds(calls)).not.toContain('download');
		expect(stored.size).toBe(0);
		expect(hasPassed).toBe(false);
		expect(output).toContain('download not measured');
		expect(output).toContain('File CPU gate: NO VERDICT');
	});
});
