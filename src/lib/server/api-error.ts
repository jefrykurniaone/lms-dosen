import { isHttpError } from '@sveltejs/kit';
import { DrizzleQueryError } from 'drizzle-orm/errors';

export type ApiErrorField = { field: string; code: string };

export type ApiErrorBody = {
	error: { code: string; message: string; status: number; fields: ApiErrorField[] };
};

type ApiErrorInit = {
	status: number;
	code: string;
	message: string;
	fields?: ApiErrorField[];
	cause?: unknown;
};

export const HTTP_STATUS = {
	CREATED: 201,
	NO_CONTENT: 204,
	BAD_REQUEST: 400,
	UNAUTHORIZED: 401,
	FORBIDDEN: 403,
	NOT_FOUND: 404,
	METHOD_NOT_ALLOWED: 405,
	REQUEST_TIMEOUT: 408,
	CONFLICT: 409,
	LENGTH_REQUIRED: 411,
	PAYLOAD_TOO_LARGE: 413,
	UNPROCESSABLE_CONTENT: 422,
	TOO_MANY_REQUESTS: 429,
	INTERNAL_SERVER_ERROR: 500
} as const;

const INTERNAL_ERROR = {
	status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
	code: 'internal_error',
	message: 'Internal server error'
};

const REQUEST_FAILED = { code: 'request_failed', message: 'Request could not be processed' };

const ERRORS_BY_STATUS: Record<number, { code: string; message: string }> = {
	[HTTP_STATUS.BAD_REQUEST]: { code: 'bad_request', message: 'Request is malformed' },
	[HTTP_STATUS.UNAUTHORIZED]: { code: 'unauthenticated', message: 'Sign in is required' },
	[HTTP_STATUS.FORBIDDEN]: { code: 'forbidden', message: 'This action is not allowed' },
	[HTTP_STATUS.NOT_FOUND]: { code: 'not_found', message: 'Resource not found' },
	[HTTP_STATUS.METHOD_NOT_ALLOWED]: {
		code: 'method_not_allowed',
		message: 'Method is not supported by this resource'
	},
	[HTTP_STATUS.LENGTH_REQUIRED]: {
		code: 'length_required',
		message: 'Request needs a Content-Length header'
	},
	[HTTP_STATUS.PAYLOAD_TOO_LARGE]: {
		code: 'payload_too_large',
		message: 'Request body is too large'
	}
};

export class ApiError extends Error {
	readonly status: number;
	readonly code: string;
	readonly fields: ApiErrorField[];

	constructor({ status, code, message, fields = [], cause }: ApiErrorInit) {
		super(message, { cause });
		this.name = 'ApiError';
		this.status = status;
		this.code = code;
		this.fields = fields;
	}
}

export function apiErrorForStatus(status: number): ApiError {
	if (status >= INTERNAL_ERROR.status) return new ApiError(INTERNAL_ERROR);
	return new ApiError({ status, ...(ERRORS_BY_STATUS[status] ?? REQUEST_FAILED) });
}

export function toApiError(error: unknown): ApiError {
	if (error instanceof ApiError) return error;
	if (isHttpError(error)) return apiErrorForStatus(error.status);
	return new ApiError({ ...INTERNAL_ERROR, cause: error });
}

export function validationFailed(fields: ApiErrorField[]): ApiError {
	return new ApiError({
		status: HTTP_STATUS.UNPROCESSABLE_CONTENT,
		code: 'validation_failed',
		message: 'Request body is invalid',
		fields
	});
}

export async function readJson(request: Request): Promise<unknown> {
	try {
		return await request.json();
	} catch (cause) {
		throw new ApiError({
			status: HTTP_STATUS.BAD_REQUEST,
			code: 'invalid_json',
			message: 'Request body is not valid JSON',
			cause
		});
	}
}

export function apiErrorResponse(error: ApiError, inheritedHeaders?: Headers): Response {
	const { code, message, status, fields } = error;
	const body: ApiErrorBody = { error: { code, message, status, fields } };
	const headers = new Headers(inheritedHeaders);
	headers.delete('content-length');
	headers.set('content-type', 'application/json');
	return new Response(JSON.stringify(body), { status, headers });
}

export function describeError(error: unknown): string {
	if (!(error instanceof Error)) return String(error);
	const summary =
		error instanceof DrizzleQueryError
			? `Failed query: ${error.query}`
			: (error.stack ?? error.message);
	return error.cause ? `${summary}\nCaused by: ${describeError(error.cause)}` : summary;
}
