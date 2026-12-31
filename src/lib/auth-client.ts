import { createContext } from 'svelte';
import { apiRequest, ApiRequestError } from '#lib/api-client.ts';
import type { LecturerTitles } from '#lib/display-name.ts';
import { derivePasswordKey } from '#lib/password-key.ts';
import type { SessionUser } from '#lib/server/auth.ts';
import { isValidUsername, normalizeUsername } from '#lib/username.ts';

export type { SessionUser };

export type SessionState = { user: SessionUser | null };

export type SetupLink = { token: string; username: string };

const SETUP_TOKEN = /^[0-9a-f]{64}$/;
const UNEXPECTED = 'unexpected';

export const [getSessionState, setSessionState] = createContext<SessionState>();

export async function fetchSessionUser(): Promise<SessionUser | null> {
	const { user } = await apiRequest<{ user: SessionUser | null }>('/api/auth/get-session');
	return user;
}

export async function signIn(username: string, password: string): Promise<SessionUser> {
	const normalized = normalizeUsername(username);
	const passwordKey = await derivePasswordKey(password, normalized);
	const { user } = await apiRequest<{ user: SessionUser }>('/api/auth/sign-in/username', {
		method: 'POST',
		body: { username: normalized, passwordKey }
	});
	return user;
}

export async function changePassword(
	username: string,
	currentPassword: string,
	password: string
): Promise<SessionUser> {
	const [currentPasswordKey, passwordKey] = await Promise.all([
		derivePasswordKey(currentPassword, username),
		derivePasswordKey(password, username)
	]);
	const { user } = await apiRequest<{ user: SessionUser }>('/api/password-changes', {
		method: 'POST',
		body: { currentPasswordKey, passwordKey }
	});
	return user;
}

export async function saveLecturerTitles(titles: LecturerTitles): Promise<SessionUser> {
	const { user } = await apiRequest<{ user: SessionUser }>('/api/lecturer-profiles/mine', {
		method: 'PUT',
		body: titles
	});
	return user;
}

export function signOut(): Promise<void> {
	return apiRequest('/api/auth/sign-out', { method: 'POST', body: {} });
}

export function readSetupLink(fragment: string): SetupLink | null {
	const parameters = new URLSearchParams(fragment.replace(/^#/, ''));
	const token = parameters.get('token') ?? '';
	const username = normalizeUsername(parameters.get('username') ?? '');
	return SETUP_TOKEN.test(token) && isValidUsername(username) ? { token, username } : null;
}

export async function redeemSetupLink(link: SetupLink, password: string): Promise<void> {
	const passwordKey = await derivePasswordKey(password, link.username);
	await apiRequest('/api/setup-link-redemptions', {
		method: 'POST',
		body: { token: link.token, username: link.username, passwordKey }
	});
}

export function failureCode(error: unknown): string {
	if (error instanceof ApiRequestError) return error.code;
	console.error(error);
	return UNEXPECTED;
}
