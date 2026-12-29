import { isRedirect, type RequestEvent } from '@sveltejs/kit';
import type { Handle, HandleServerError } from '@sveltejs/kit/hooks';
import {
	apiErrorForStatus,
	apiErrorResponse,
	describeError,
	toApiError,
	type ApiError
} from '#lib/server/api-error.ts';
import { serverSecret } from '#lib/server/auth.ts';
import { assertPasswordChanged } from '#lib/server/password-gate.ts';

const API_PATH = /^\/api(\/|$)/;
const METHOD_NOT_ALLOWED = 405;
const FIRST_SERVER_ERROR = 500;

function isApiRequest({ route, url }: RequestEvent): boolean {
	return API_PATH.test(route?.id ?? url.pathname);
}

function reportError(event: RequestEvent, error: unknown): ApiError {
	const apiError = toApiError(error);
	if (apiError.status >= FIRST_SERVER_ERROR) {
		console.error({
			message: 'Request failed',
			method: event.request.method,
			route: event.route.id,
			code: apiError.code,
			error: describeError(error)
		});
	}
	return apiError;
}

function failureOf(event: RequestEvent, response: Response): ApiError | undefined {
	if (event.locals.apiError) return event.locals.apiError;
	if (response.status === METHOD_NOT_ALLOWED) return apiErrorForStatus(METHOD_NOT_ALLOWED);
	return undefined;
}

export const handle: Handle = async ({ event, resolve }) => {
	if (!isApiRequest(event)) return resolve(event);

	try {
		serverSecret();
		await assertPasswordChanged(event);
		const response = await resolve(event);
		const failure = failureOf(event, response);
		return failure ? apiErrorResponse(failure, response.headers) : response;
	} catch (error) {
		if (isRedirect(error)) throw error;
		return apiErrorResponse(reportError(event, error));
	}
};

export const handleError: HandleServerError = ({ kind, error, event }) => {
	const apiError = kind === 'unknown' ? reportError(event, error) : apiErrorForStatus(error.status);
	event.locals.apiError = apiError;
	return { status: apiError.status, message: apiError.message };
};
