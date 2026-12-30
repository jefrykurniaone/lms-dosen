import { exports } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '#lib/api-client.ts';

const ORIGIN = 'https://lms.example';

function answerWith(respond: (request: Request) => Response | Promise<Response>) {
	vi.stubGlobal('fetch', async (path: string, init: RequestInit) =>
		respond(new Request(new URL(path, ORIGIN), init))
	);
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('apiRequest against the Worker', () => {
	it('returns the JSON of a successful answer', async () => {
		answerWith((request) => exports.default!.fetch(request));

		expect(await apiRequest('/api/health')).toEqual({ status: 'ok' });
	});

	it('throws the code, status and fields of an API error', async () => {
		answerWith((request) => exports.default!.fetch(request));

		await expect(apiRequest('/api/missing', { method: 'DELETE' })).rejects.toMatchObject({
			code: 'not_found',
			status: 404,
			fields: []
		});
	});
});

describe('apiRequest', () => {
	it('sends the body as JSON', async () => {
		answerWith(async (request) =>
			Response.json({
				method: request.method,
				contentType: request.headers.get('content-type'),
				body: await request.json()
			})
		);

		expect(await apiRequest('/api/echo', { method: 'POST', body: { name: 'Sample' } })).toEqual({
			method: 'POST',
			contentType: 'application/json',
			body: { name: 'Sample' }
		});
	});

	it('returns nothing for 204', async () => {
		answerWith(() => new Response(null, { status: 204 }));

		expect(await apiRequest('/api/items/1', { method: 'DELETE' })).toBeUndefined();
	});

	it('reports a missing answer as network_error', async () => {
		answerWith(() => {
			throw new TypeError('offline');
		});

		await expect(apiRequest('/api/health')).rejects.toMatchObject({
			code: 'network_error',
			status: 0
		});
	});

	it('reports an answer that is not JSON as unexpected_response', async () => {
		answerWith(() => new Response('<h1>Bad gateway</h1>', { status: 502 }));

		await expect(apiRequest('/api/health')).rejects.toMatchObject({
			code: 'unexpected_response',
			status: 502
		});
	});
});
