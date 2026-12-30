import type { ApiErrorBody, ApiErrorField } from '#lib/server/api-error.ts';

type ApiRequestOptions = {
	method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	body?: unknown;
};

type ApiRequestErrorInit = {
	status: number;
	code: string;
	message: string;
	fields?: ApiErrorField[];
	cause?: unknown;
};

const NO_CONTENT = 204;
const NO_RESPONSE = 0;

export class ApiRequestError extends Error {
	readonly status: number;
	readonly code: string;
	readonly fields: ApiErrorField[];

	constructor({ status, code, message, fields = [], cause }: ApiRequestErrorInit) {
		super(message, { cause });
		this.name = 'ApiRequestError';
		this.status = status;
		this.code = code;
		this.fields = fields;
	}
}

async function send(path: string, { method = 'GET', body }: ApiRequestOptions): Promise<Response> {
	const headers = new Headers({ accept: 'application/json' });
	if (method !== 'GET') headers.set('content-type', 'application/json');

	try {
		return await fetch(path, { method, headers, body: JSON.stringify(body) });
	} catch (cause) {
		throw new ApiRequestError({
			status: NO_RESPONSE,
			code: 'network_error',
			message: `${method} ${path} got no response`,
			cause
		});
	}
}

async function parse(path: string, response: Response): Promise<unknown> {
	try {
		return await response.json();
	} catch (cause) {
		throw new ApiRequestError({
			status: response.status,
			code: 'unexpected_response',
			message: `${path} did not answer with JSON`,
			cause
		});
	}
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
	const response = await send(path, options);
	if (response.status === NO_CONTENT) return undefined as T;

	const payload = await parse(path, response);
	if (!response.ok) throw new ApiRequestError((payload as ApiErrorBody).error);
	return payload as T;
}
