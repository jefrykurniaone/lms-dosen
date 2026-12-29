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

const INTERNAL_ERROR = {
	status: 500,
	code: 'internal_error',
	message: 'Internal server error'
};

const REQUEST_FAILED = { code: 'request_failed', message: 'Request could not be processed' };

const ERRORS_BY_STATUS: Record<number, { code: string; message: string }> = {
	400: { code: 'bad_request', message: 'Request is malformed' },
	401: { code: 'unauthenticated', message: 'Sign in is required' },
	403: { code: 'forbidden', message: 'This action is not allowed' },
	404: { code: 'not_found', message: 'Resource not found' },
	405: { code: 'method_not_allowed', message: 'Method is not supported by this resource' },
	413: { code: 'payload_too_large', message: 'Request body is too large' }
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
		status: 422,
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
			status: 400,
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
