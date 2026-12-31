import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '#lib/api-client.ts';
import { fetchFile, problemOf } from '#lib/pdf-document.ts';

const PATH = '/api/sections/contoh/files/contoh';
const PDF = '%PDF-1.7 contoh';
const PDF_TYPE = 'application/pdf';
const DISPOSITION = "attachment; filename*=UTF-8''modul%201%20%C4%81.pdf";

function answer(body: BodyInit | null, init: ResponseInit = {}) {
	const fetched = vi.fn(() => Promise.resolve(new Response(body, init)));
	vi.stubGlobal('fetch', fetched);
	return fetched;
}

function fetching(signal = new AbortController().signal) {
	return fetchFile(PATH, signal);
}

async function refusal(): Promise<ApiRequestError> {
	return fetching().then(
		() => expect.fail('the file was delivered'),
		(error: unknown) => error as ApiRequestError
	);
}

function brokenBody(cause: Error): ReadableStream {
	return new ReadableStream({ start: (controller) => controller.error(cause) });
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('fetchFile', () => {
	it('delivers the bytes of a PDF under its stored name', async () => {
		const headers = { 'content-type': PDF_TYPE, 'content-disposition': DISPOSITION };
		const fetched = answer(PDF, { headers });
		const { signal } = new AbortController();

		const { name, data } = await fetching(signal);

		expect(fetched).toHaveBeenCalledWith(PATH, { signal });
		expect(name).toBe('modul 1 ā.pdf');
		expect(new TextDecoder().decode(data!)).toBe(PDF);
	});

	it('names a file that is not a PDF without reading it', async () => {
		const cancel = vi.fn();
		const headers = { 'content-type': 'application/msword' };
		answer(new ReadableStream({ cancel }), { headers });

		expect(await fetching()).toEqual({ name: null, data: null });
		expect(cancel).toHaveBeenCalledOnce();
	});

	it.each([401, 404, 500])('refuses an answer of %i with its status', async (status) => {
		answer('', { status });

		expect(await refusal()).toMatchObject({ status, code: 'request_failed' });
	});

	it('reports a request that got no answer as a network error', async () => {
		const cause = new TypeError('offline');
		vi.stubGlobal('fetch', () => Promise.reject(cause));

		expect(await refusal()).toMatchObject({ status: 0, code: 'network_error', cause });
	});

	it('reports a body that breaks off as a network error', async () => {
		answer(brokenBody(new TypeError('cut off')), { headers: { 'content-type': PDF_TYPE } });

		expect(await refusal()).toMatchObject({ status: 0, code: 'network_error' });
	});
});

describe('problemOf', () => {
	const refused = (status: number) =>
		new ApiRequestError({ status, code: 'request_failed', message: 'contoh' });
	const named = (name: string) => Object.assign(new Error('contoh'), { name });

	it.each([
		['signed_out', refused(401)],
		['missing', refused(404)],
		['failed', refused(500)],
		['failed', refused(0)],
		['password', named('PasswordException')],
		['damaged', named('InvalidPDFException')],
		['unsupported', new Error('contoh')],
		['unsupported', 'contoh']
	])('calls it %s', (problem, error) => {
		expect(problemOf(error)).toBe(problem);
	});
});
