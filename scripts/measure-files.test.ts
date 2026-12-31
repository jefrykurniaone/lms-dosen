import { beforeEach, describe, expect, it, vi } from 'vitest';
import { measureFiles, readSettings } from './measure-files.ts';

vi.mock('node:timers/promises', () => ({
	setTimeout: (ms: number) => Promise.resolve(void vi.setSystemTime(Date.now() + ms))
}));

const BYTES_PER_MB = 1_000_000;
const ORIGIN = 'https://app.example';
const ARGUMENTS = [
	...['--origin', ORIGIN, '--worker', 'contoh'],
	...['--username', 'dosen.contoh', '--section', 'kelas-contoh']
];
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

function settingsFor(...extra: string[]) {
	return readSettings([...ARGUMENTS, ...extra], ENVIRONMENT);
}

describe('--megabytes', () => {
	it.each([
		['25 MB when it is left out', [], 25],
		['the smallest file', ['--megabytes', '1'], 1],
		['5 MB', ['--megabytes', '5'], 5],
		['the largest file', ['--megabytes', '25'], 25]
	])('gives %s', (_case, extra, megabytes) => {
		expect(settingsFor(...extra).fileBytes).toBe(megabytes * BYTES_PER_MB);
	});

	it.each(['0', '26', '-1', '2.5', '1e1', '0x5', '', ' ', '5 MB'])('refuses "%s"', (value) => {
		expect(() => settingsFor(`--megabytes=${value}`)).toThrow(
			'--megabytes must be a whole number from 1 to 25'
		);
	});

	it('refuses the option without a value', () => {
		expect(() => settingsFor('--megabytes')).toThrow('Unknown or incomplete argument');
	});
});

function fakeCloud(storedBytes: (sent: number) => number, downloadedBytes: number) {
	const sentSizes: number[] = [];
	const answerUpload = (body: Uint8Array) => {
		sentSizes.push(body.length);
		const file = { id: `file-${sentSizes.length}`, sizeBytes: storedBytes(body.length) };
		return Response.json({ file }, { status: 201 });
	};
	const answer = (method: string, path: string, body: unknown) => {
		if (path.endsWith('sign-in/username')) {
			return new Response('', { headers: { 'set-cookie': 'sesi=1' } });
		}
		if (method === 'DELETE') return new Response(null, { status: 204 });
		if (path.endsWith('/files')) return answerUpload(body as Uint8Array);
		if (method === 'POST') return Response.json({ material: { id: 'materi-1' } }, { status: 201 });
		if (path.endsWith('/materials')) return Response.json({ materials: [] });
		return new Response(new Uint8Array(downloadedBytes));
	};
	const analytics = () => {
		const account = { workersInvocationsAdaptive: Array(100).fill(RECORDED) };
		return Response.json({ data: { viewer: { accounts: [account] } } });
	};
	const fetcher = (url: string, { method = 'GET', body }: RequestInit = {}) => {
		const { origin, pathname } = new URL(url);
		return Promise.resolve(origin === ORIGIN ? answer(method, pathname, body) : analytics());
	};
	return { sentSizes, fetcher };
}

describe('a measurement with files of 2 MB', () => {
	const SIZE = 2 * BYTES_PER_MB;
	let printed: string[];

	beforeEach(() => {
		printed = [];
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-01-01T00:01:00Z'));
		vi.spyOn(console, 'log').mockImplementation((line: string) => void printed.push(line));
	});

	async function run(storedBytes = (sent: number) => sent, downloadedBytes = SIZE) {
		const { sentSizes, fetcher } = fakeCloud(storedBytes, downloadedBytes);
		vi.stubGlobal('fetch', fetcher);
		const hasPassed = await measureFiles(settingsFor('--megabytes', '2'));
		return { sentSizes, hasPassed, output: printed.join('\n') };
	}

	it('sends, estimates and reports that size', async () => {
		const { sentSizes, hasPassed, output } = await run();

		expect(sentSizes).toEqual(Array(100).fill(SIZE));
		expect(hasPassed).toBe(true);
		expect(output).toContain('100 uploads and 100 downloads of 2000000 bytes');
		expect(output).toContain('about 0.2 GB up and 0.2 GB down');
		expect(output).toContain('sending takes about 10 minutes');
		expect(output).toContain('File size: 2 MB (2000000 bytes)');
	});

	it('does not accept an upload stored with another size', async () => {
		const { hasPassed, output } = await run(() => SIZE - 1);

		expect(hasPassed).toBe(false);
		expect(output).toContain('An upload was stored with 1999999 bytes');
	});

	it('does not accept a download of another size', async () => {
		const { hasPassed, output } = await run(undefined, SIZE + 1);

		expect(hasPassed).toBe(false);
		expect(output).toContain('A download ended after 2000001 bytes');
	});
});
