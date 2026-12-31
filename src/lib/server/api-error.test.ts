import { env, exports } from 'cloudflare:workers';
import { error, type RequestEvent } from '@sveltejs/kit';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	ApiError,
	apiErrorForStatus,
	apiErrorResponse,
	describeError,
	readJson,
	toApiError,
	validationFailed
} from '#lib/server/api-error.ts';
import { handle } from '../../hooks.server.ts';

const ORIGIN = 'https://lms.example';
const INTERNAL_ERROR_BODY = {
	error: {
		code: 'internal_error',
		message: 'Internal server error',
		status: 500,
		fields: []
	}
};

function call(path: string, init?: RequestInit) {
	return exports.default!.fetch(`${ORIGIN}${path}`, init);
}

function thrownBy(action: () => unknown): unknown {
	try {
		return action();
	} catch (thrown) {
		return thrown;
	}
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('API responses', () => {
	it.each(['GET', 'POST', 'DELETE'])(
		'answers %s on an unknown address with 404',
		async (method) => {
			const response = await call('/api/nothing/here', {
				method,
				headers: { accept: 'text/html', 'content-type': 'application/json' }
			});

			expect(response.status).toBe(404);
			expect(response.headers.get('content-type')).toBe('application/json');
			expect(await response.json()).toEqual({
				error: { code: 'not_found', message: 'Resource not found', status: 404, fields: [] }
			});
		}
	);

	it('answers an unsupported method with 405 and the allowed methods', async () => {
		const response = await call('/api/health', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' }
		});

		expect(response.status).toBe(405);
		expect(response.headers.get('allow')).toBe('GET, HEAD');
		expect(await response.json()).toMatchObject({
			error: { code: 'method_not_allowed', status: 405 }
		});
	});

	it('hides the details of an unexpected failure and logs it once', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		vi.spyOn(env.DB, 'prepare').mockImplementation(() => {
			throw new Error('secret database detail');
		});

		const response = await call('/api/health');

		expect(response.status).toBe(500);
		expect(await response.json()).toEqual(INTERNAL_ERROR_BODY);
		expect(log).toHaveBeenCalledOnce();
		expect(log).toHaveBeenCalledWith(
			expect.objectContaining({
				method: 'GET',
				route: '/api/health',
				error: expect.stringContaining('secret database detail') as string
			})
		);
	});
});

describe('handle', () => {
	it('shapes an ApiError thrown by a hook that runs after it', async () => {
		const event = { url: new URL('/api/sections', ORIGIN), locals: {} } as RequestEvent;
		const response = await handle({
			event,
			resolve: () => Promise.reject(apiErrorForStatus(401))
		});

		expect(response.status).toBe(401);
		expect(await response.json()).toMatchObject({ error: { code: 'unauthenticated' } });
	});
});

describe('apiErrorResponse', () => {
	it('lists the invalid fields of a rejected body', async () => {
		const response = apiErrorResponse(validationFailed([{ field: 'username', code: 'required' }]));

		expect(response.status).toBe(422);
		expect(await response.json()).toEqual({
			error: {
				code: 'validation_failed',
				message: 'Request body is invalid',
				status: 422,
				fields: [{ field: 'username', code: 'required' }]
			}
		});
	});

	it('keeps the cookies of the response it replaces', () => {
		const response = apiErrorResponse(
			new ApiError({ status: 401, code: 'session_expired', message: 'Session expired' }),
			new Headers({ 'set-cookie': 'session=; Max-Age=0', 'content-length': '2' })
		);

		expect(response.headers.get('set-cookie')).toBe('session=; Max-Age=0');
		expect(response.headers.get('content-length')).toBeNull();
	});
});

describe('toApiError', () => {
	it('keeps an ApiError as it is', () => {
		const conflict = new ApiError({ status: 409, code: 'duplicate', message: 'Already exists' });

		expect(toApiError(conflict)).toBe(conflict);
	});

	it.each([
		[403, 'forbidden'],
		[411, 'length_required'],
		[418, 'request_failed'],
		[503, 'internal_error']
	])('maps a framework error with status %i to %s', (status, code) => {
		expect(toApiError(thrownBy(() => error(status, 'framework text')))).toMatchObject({ code });
	});

	it('turns anything else into internal_error', () => {
		expect(toApiError('unexpected')).toMatchObject({ status: 500, code: 'internal_error' });
	});
});

describe('describeError', () => {
	it('names the failed query and its cause without the bound values', () => {
		const failure = new DrizzleQueryError(
			'insert into "users" values (?)',
			['private value'],
			new Error('UNIQUE constraint failed')
		);

		const description = describeError(failure);

		expect(description).toContain('insert into "users"');
		expect(description).toContain('UNIQUE constraint failed');
		expect(description).not.toContain('private value');
	});
});

describe('readJson', () => {
	it('returns the parsed body', async () => {
		const request = new Request(ORIGIN, { method: 'POST', body: '{"name":"Sample"}' });

		expect(await readJson(request)).toEqual({ name: 'Sample' });
	});

	it('rejects a malformed body with invalid_json', async () => {
		const request = new Request(ORIGIN, { method: 'POST', body: '{' });

		await expect(readJson(request)).rejects.toMatchObject({ status: 400, code: 'invalid_json' });
	});
});
