import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { measureScores, readSettings } from './measure-scores.ts';
import { cleaningSqlOf, NO_OWN_SCORES, type SampleClass } from './sample-app.ts';
import { prepare, readSettings as readPreparation } from './sample-class.ts';

vi.mock('node:timers/promises', () => ({
	setTimeout: (ms: number) => Promise.resolve(void vi.setSystemTime(Date.now() + ms))
}));

const ORIGIN = 'https://lms-dosen-uji.contoh.workers.dev';
const SECRETS = ['kata-sandi-contoh', 'token-contoh', 'sandi-murid-contoh', 'sandi-awal-contoh'];
const PASSWORD_KEY = /[0-9a-f]{64}/;
const ENVIRONMENT = {
	MEASURE_PASSWORD: 'kata-sandi-contoh',
	CLOUDFLARE_API_TOKEN: 'token-contoh',
	CLOUDFLARE_ACCOUNT_ID: 'akun-contoh'
};
const RECORDED = {
	sum: { requests: 1 },
	avg: { sampleInterval: 1 },
	quantiles: { cpuTimeP99: 3000 },
	dimensions: { status: 'success' }
};
const SLOW = { ...RECORDED, quantiles: { cpuTimeP99: 9000 } };
const STOPPED = { ...RECORDED, dimensions: { status: 'exceededResources' } };
const NOT_FOUND = { error: { code: 'not_found' } };

type Faults = {
	rows?: unknown[];
	students?: number;
	assessments?: number;
	isMineAbsent?: boolean;
	saveAnswer?: (value: number, count: number) => Response;
};

let folder = '';
let printed: string[] = [];

beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'measure-scores-'));
	printed = [];
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-01-01T00:01:00Z'));
	vi.spyOn(console, 'log').mockImplementation((line: string) => void printed.push(line));
});

afterEach(() => rmSync(folder, { recursive: true }));

function sampleFile(change: object = {}, text?: string): string {
	const file = join(folder, 'sample-class.json');
	const student = {
		studentNumber: '999000000001',
		initialPassword: 'sandi-awal-contoh',
		password: 'sandi-murid-contoh'
	};
	const ids = { studentIds: Array(100).fill('m'), assessmentIds: Array(12).fill('p') };
	const sample = { student, sectionId: 'kelas', ...ids, ...change };
	writeFileSync(file, text ?? JSON.stringify(sample));
	return file;
}

function settingsFor(file: string, origin = ORIGIN, worker = 'lms-dosen-uji') {
	const argv = ['--origin', origin, '--worker', worker, '--username', 'dosen.ukur', '--file', file];
	return readSettings(argv, ENVIRONMENT);
}

function tableOf({ students = 100, assessments = 12 }: Faults) {
	const listed = Array.from({ length: assessments }, (_, index) => ({
		id: `p${index}`,
		assignmentId: index === 0 ? 'tugas' : null
	}));
	const rows = Array.from({ length: students }, (_, index) => ({ id: `m${index}` }));
	const scheme = { components: [{ id: 'k', assessments: listed }] };
	return { scheme, students: rows, scores: { p1: { m0: 5000 } } };
}

function fakeCloud(faults: Faults) {
	const requests: { at: number; method: string; path: string; value?: number }[] = [];
	const windows = new Map<string, { start: string; end: string }>();
	let saves = 0;
	const save = (value: number) =>
		faults.saveAnswer?.(value, (saves += 1)) ?? Response.json({ score: { value } });
	const mine = () => {
		if (faults.isMineAbsent) return Response.json(NOT_FOUND, { status: 404 });
		return Response.json({ scores: { components: [{ assessments: Array(12).fill({}) }] } });
	};
	const answer = (method: string, path: string, value: number) => {
		if (path.endsWith('sign-in/username')) {
			return new Response('', { headers: { 'set-cookie': 'sesi=1' } });
		}
		if (path.endsWith('sign-out')) return new Response(null, { status: 204 });
		if (method === 'PUT') return save(value);
		return path.endsWith('mine') ? mine() : Response.json(tableOf(faults));
	};
	const analytics = (variables: { start: string; end: string }) => {
		windows.set(variables.start, variables);
		const isSecondOperation = windows.size === 3;
		const rows = (isSecondOperation && faults.rows) || Array(100).fill(RECORDED);
		const account = { workersInvocationsAdaptive: rows };
		return Response.json({ data: { viewer: { accounts: [account] } } });
	};
	vi.stubGlobal('fetch', (url: string, { method = 'GET', body }: RequestInit = {}) => {
		const { origin, pathname } = new URL(url);
		const sent = JSON.parse((body as string | undefined) ?? '{}') as Record<string, never>;
		if (origin !== ORIGIN) return Promise.resolve(analytics(sent.variables!));
		requests.push({ at: Date.now(), method, path: pathname, value: sent.value });
		return Promise.resolve(answer(method, pathname, sent.value!));
	});
	const measured = () => [...windows.values()].slice(1);
	return { requests, measured };
}

async function run(faults: Faults = {}) {
	const cloud = fakeCloud(faults);
	const hasPassed = await measureScores(settingsFor(sampleFile()));
	return { ...cloud, hasPassed, output: printed.join('\n') };
}

function expectNoSecret(text: string) {
	for (const secret of SECRETS) expect(text).not.toContain(secret);
	expect(text).not.toMatch(PASSWORD_KEY);
}

describe('the measurement', { timeout: 30_000 }, () => {
	it('passes, sends 100 requests in each window and signs out after the last', async () => {
		const { hasPassed, output, requests, measured } = await run();

		expect(hasPassed).toBe(true);
		expect(output).toContain('Score CPU gate: PASS');
		expect(output).toContain('killing this run leaves one row in table sessions');
		expect(output).toContain('none, every session was signed out');
		const inWindows = measured().map(({ start, end }) =>
			requests.filter(({ at }) => at >= Date.parse(start) && at <= Date.parse(end))
		);
		expect(inWindows.map((sent) => [sent.length, new Set(sent.map((r) => r.path)).size])).toEqual([
			[100, 1],
			[100, 1],
			[100, 1]
		]);
		expect(new Set(inWindows[1]?.map(({ value }) => value)).size).toBe(100);
		expect(requests.at(-1)?.path).toBe('/api/auth/sign-out');
		expectNoSecret(output);
	});

	const oneWrong = (value: number, count: number) =>
		Response.json({ score: { value: count === 5 ? value + 1 : value } });
	const oneStopped = (value: number, count: number) =>
		count === 5 ? new Response('', { status: 503 }) : Response.json({ score: { value } });

	it.each<[string, Faults, string]>([
		['3 above 8 ms', { rows: [...Array<object>(97).fill(RECORDED), SLOW, SLOW, SLOW] }, 'FAIL'],
		['94 recorded', { rows: Array<object>(94).fill(RECORDED) }, 'NO VERDICT'],
		['one wrong answer', { saveAnswer: oneWrong }, 'FAIL'],
		[
			'one stopped by Cloudflare',
			{ saveAnswer: oneStopped, rows: [...Array<object>(99).fill(RECORDED), STOPPED] },
			'FAIL'
		]
	])('does not pass with %s', async (_case, faults, verdict) => {
		const { hasPassed, output } = await run(faults);

		expect(hasPassed).toBe(false);
		expect(output).toContain(`Score CPU gate: ${verdict}`);
	});
});

describe('what the measurement refuses', { timeout: 30_000 }, () => {
	it.each([
		'https://lms-dosen.contoh.workers.dev',
		'https://lms.example.com',
		'https://lms-dosen-uji.example.com',
		'https://lms-dosen-uji.contoh.workers.dev.example.com',
		'http://lms-dosen-uji.contoh.workers.dev',
		'http://localhost:4430',
		'https://localhost.example.com'
	])('the address %s', (origin) => {
		expect(() => settingsFor('file', origin)).toThrow('production and every other address');
	});

	it('the production Worker name', () => {
		expect(() => settingsFor('file', ORIGIN, 'lms-dosen')).toThrow('--worker must be');
	});

	it.each([
		['99 students', { studentIds: Array(99).fill('m') }, 'lists 99 students and 12 assessments'],
		['11 assessments', { assessmentIds: Array(11).fill('p') }, 'lists 100 students and 11']
	])('a file with %s, before any request', async (_case, change, message) => {
		const { requests } = fakeCloud({});

		await expect(measureScores(settingsFor(sampleFile(change)))).rejects.toThrow(message);

		expect(requests).toEqual([]);
	});

	it.each<[string, Faults, string]>([
		['99 students', { students: 99 }, 'has 99 students and 12 assessments'],
		['11 assessments', { assessments: 11 }, 'has 100 students and 11 assessments'],
		['no address for own scores', { isMineAbsent: true }, NO_OWN_SCORES]
	])('a Kelas with %s, and signs out', async (_case, faults, message) => {
		const { requests } = fakeCloud(faults);

		await expect(measureScores(settingsFor(sampleFile()))).rejects.toThrow(message);

		expect(requests.filter(({ method }) => method === 'PUT')).toEqual([]);
		expect(requests.at(-1)?.path).toBe('/api/auth/sign-out');
		expectNoSecret(printed.join('\n'));
	});

	it('a file that is not JSON, without quoting it', async () => {
		const file = sampleFile({}, '{"password": sandi-murid-contoh');

		const failure = await measureScores(settingsFor(file)).catch((error: Error) => error.message);

		expect(failure).toBe(`Cannot read ${file}: it is not JSON`);
	});

	it('a refused sign-in, without printing a secret', async () => {
		vi.stubGlobal('fetch', (url: string) => {
			const account = { workersInvocationsAdaptive: [] };
			const answer = url.startsWith(ORIGIN)
				? new Response('', { status: 401 })
				: Response.json({ data: { viewer: { accounts: [account] } } });
			return Promise.resolve(answer);
		});

		const failure = await measureScores(settingsFor(sampleFile())).catch(
			(error: Error) => error.message
		);

		expect(failure).toBe('The sign-in of the lecturer was refused');
		expectNoSecret(`${String(failure)}\n${printed.join('\n')}`);
	});
});

describe('the address of the preparation', () => {
	const read = (origin: string, env: NodeJS.ProcessEnv = ENVIRONMENT) =>
		readPreparation(['--username', 'dosen.ukur', '--origin', origin], env);

	it.each([ORIGIN, 'http://localhost:4430', 'http://127.0.0.1:4430'])('takes %s', (origin) => {
		expect(read(origin).origin).toBe(origin);
	});

	it.each([
		'https://lms-dosen.contoh.workers.dev',
		'http://localhost.example.com',
		'http://127.0.0.1.example.com',
		'http://localhost@example.com',
		'https://lms-dosen-uji.contoh.workers.dev.example.com'
	])('refuses %s', (origin) => {
		expect(() => read(origin)).toThrow('production and every other address are refused');
	});

	it('needs the password from the environment', () => {
		expect(() => read(ORIGIN, {})).toThrow('MEASURE_PASSWORD is required');
	});

	it('will not continue a file that another address wrote', async () => {
		sampleFile({ origin: 'http://127.0.0.1:4430', username: 'dosen.ukur' });

		await expect(prepare({ ...read(ORIGIN), folder })).rejects.toThrow(
			'belongs to another address or account'
		);
	});
});

describe('the ids in the cleaning SQL', () => {
	const sqlOf = (sample: object) =>
		cleaningSqlOf({ studentIds: [], ...sample } as unknown as SampleClass);

	it('keeps a term that was there before', () => {
		expect(sqlOf({ termId: 'term-sample' })).not.toContain('terms');
	});

	it('refuses an id that could end the string', () => {
		expect(() => sqlOf({ sectionId: "a' or 1=1 --" })).toThrow('a character no id has');
	});
});
