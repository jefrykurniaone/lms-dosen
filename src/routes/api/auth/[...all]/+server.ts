import { isPasswordKey } from '#lib/password-key.ts';
import {
	apiErrorForStatus,
	readJson,
	validationFailed,
	type ApiErrorField
} from '#lib/server/api-error.ts';
import { assertSameOrigin, lookUpSession, signIn, signOut } from '#lib/server/auth.ts';
import type { RequestEvent, RequestHandler } from './$types';

const NOT_FOUND = 404;
const NO_CONTENT = 204;
const MAXIMUM_USERNAME_LENGTH = 64;
const NO_STORE = 'no-store';

function withCookies(cookies: string[], body: unknown, status = 200): Response {
	const headers = new Headers({ 'cache-control': NO_STORE });
	for (const cookie of cookies) headers.append('set-cookie', cookie);
	if (status === NO_CONTENT) return new Response(null, { status, headers });
	return Response.json(body, { status, headers });
}

function isUsername(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0 && value.length <= MAXIMUM_USERNAME_LENGTH;
}

function readCredentials(body: unknown): { username: string; passwordKey: string } {
	const { username, passwordKey } = (body ?? {}) as Record<string, unknown>;
	const fields: ApiErrorField[] = [];
	if (!isUsername(username)) fields.push({ field: 'username', code: 'invalid' });
	if (!isPasswordKey(passwordKey)) fields.push({ field: 'passwordKey', code: 'invalid' });
	if (!isUsername(username) || !isPasswordKey(passwordKey)) throw validationFailed(fields);
	return { username, passwordKey };
}

async function signInWithUsername({ request, url }: RequestEvent): Promise<Response> {
	assertSameOrigin(request, url);
	const { username, passwordKey } = readCredentials(await readJson(request));
	const { user, cookies } = await signIn(username, passwordKey);
	return withCookies(cookies, { user });
}

async function endSession({ request, url }: RequestEvent): Promise<Response> {
	assertSameOrigin(request, url);
	return withCookies(await signOut(request.headers), null, NO_CONTENT);
}

async function readSession({ request }: RequestEvent): Promise<Response> {
	const { user, cookies } = await lookUpSession(request.headers);
	return withCookies(cookies, { user });
}

const ENDPOINTS = new Map<string, (event: RequestEvent) => Promise<Response>>([
	['POST sign-in/username', signInWithUsername],
	['POST sign-out', endSession],
	['GET get-session', readSession]
]);

export const fallback: RequestHandler = (event) => {
	const endpoint = ENDPOINTS.get(`${event.request.method} ${event.params.all}`);
	if (!endpoint) throw apiErrorForStatus(NOT_FOUND);
	return endpoint(event);
};
