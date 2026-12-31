import { env } from 'cloudflare:workers';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthEndpoint } from 'better-auth/api';
import { deleteSessionCookie, setSessionCookie } from 'better-auth/cookies';
import { betterAuth } from 'better-auth/minimal';
import { username as usernamePlugin } from 'better-auth/plugins/username';
import { and, eq, not } from 'drizzle-orm';
import type { LecturerTitles } from '#lib/display-name.ts';
import { ApiError, HTTP_STATUS } from '#lib/server/api-error.ts';
import { getDb } from '#lib/server/db/client.ts';
import { accounts, sessions, users, verifications, type UserRole } from '#lib/server/db/schema.ts';
import {
	attemptPassword,
	isCurrentPasswordHash,
	type VerifiedUser
} from '#lib/server/login-attempts.ts';
import { hashPasswordKey, verifyPasswordKey } from '#lib/server/password-hash.ts';
import { isValidUsername, normalizeUsername } from '#lib/username.ts';

export type SessionUser = LecturerTitles & {
	id: string;
	username: string;
	name: string;
	role: UserRole;
	mustChangePassword: boolean;
};

type OpenedSession = { user: SessionUser; cookies: string[] };

type SessionLookup = { user: SessionUser | null; cookies: string[] };

export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const MINIMUM_SECRET_LENGTH = 32;
export const TEST_SECRET_PREFIX = 'insecure-test-only-';

const MODES_WITH_TEST_SECRET = ['test', 'e2e'];
const UNUSED_HASH = '0'.repeat(64);
const NO_TITLES: LecturerTitles = { titlePrefix: null, titleSuffix: null };
const OPTIONAL_TEXT = { type: 'string', required: false, input: false } as const;
const PASSWORDS_STAY_OUTSIDE =
	'Better Auth never hashes or checks a password here; login-attempts.ts does';

function misconfigured(detail: string): ApiError {
	return new ApiError({
		status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
		code: 'server_misconfigured',
		message: 'Server configuration is incomplete',
		cause: new Error(detail)
	});
}

export function usableSecret(secret: string | undefined, mode: string): string {
	if (!secret || secret.length < MINIMUM_SECRET_LENGTH) {
		throw misconfigured(
			`SERVER_SECRET is ${secret ? 'too short' : 'missing'}: it needs at least ${MINIMUM_SECRET_LENGTH} characters. Set it as a Worker secret, or in .dev.vars for a local server. The API refuses to run without it.`
		);
	}
	if (secret.startsWith(TEST_SECRET_PREFIX) && !MODES_WITH_TEST_SECRET.includes(mode)) {
		throw misconfigured(
			`SERVER_SECRET holds a value reserved for automated tests, which is public. Set a random secret. The API refuses to run with it in mode "${mode}".`
		);
	}
	return secret;
}

export function serverSecret(): string {
	return usableSecret(env.SERVER_SECRET, import.meta.env.MODE);
}

const verifiedSessions = {
	id: 'verified-sessions',
	endpoints: {
		createVerifiedSession: createAuthEndpoint(
			{ method: 'POST', metadata: { SERVER_ONLY: true, $Infer: { body: {} as VerifiedUser } } },
			async (ctx) => {
				const user = ctx.body;
				const session = await ctx.context.internalAdapter.createSession(user.id);
				await setSessionCookie(ctx, { session, user });
				return ctx.json({ sessionId: session.id });
			}
		),
		endVerifiedSession: createAuthEndpoint(
			{ method: 'POST', requireHeaders: true, metadata: { SERVER_ONLY: true } },
			async (ctx) => {
				const { authCookies, secret } = ctx.context;
				const token = await ctx.getSignedCookie(authCookies.sessionToken.name, secret);
				if (token) await getDb().delete(sessions).where(eq(sessions.token, token));
				deleteSessionCookie(ctx);
				return ctx.json(null);
			}
		)
	}
};

function refusePasswordWork(): Promise<never> {
	return Promise.reject(new Error(PASSWORDS_STAY_OUTSIDE));
}

function createAuth(secret: string) {
	return betterAuth({
		secret,
		database: drizzleAdapter(getDb(), {
			provider: 'sqlite',
			schema: { user: users, session: sessions, account: accounts, verification: verifications }
		}),
		emailAndPassword: {
			enabled: false,
			password: { hash: refusePasswordWork, verify: refusePasswordWork }
		},
		user: {
			additionalFields: {
				role: { type: 'string', required: true, input: false },
				titlePrefix: OPTIONAL_TEXT,
				titleSuffix: OPTIONAL_TEXT,
				mustChangePassword: { type: 'boolean', required: true, defaultValue: false, input: false }
			}
		},
		session: { expiresIn: SESSION_TTL_SECONDS, disableSessionRefresh: true },
		rateLimit: { enabled: false },
		telemetry: { enabled: false },
		logger: { disabled: true },
		advanced: { useSecureCookies: true, ipAddress: { disableIpTracking: true } },
		plugins: [
			usernamePlugin({
				usernameNormalization: normalizeUsername,
				usernameValidator: isValidUsername
			}),
			verifiedSessions
		]
	});
}

let current: { secret: string; auth: ReturnType<typeof createAuth> } | undefined;

const sessionLookups = new WeakMap<Headers, Promise<SessionLookup>>();

export function getAuth() {
	const secret = serverSecret();
	if (current?.secret !== secret) current = { secret, auth: createAuth(secret) };
	return current.auth;
}

function cookieOnly(headers: Headers): Headers {
	return new Headers({ cookie: headers.get('cookie') ?? '' });
}

type StoredUser = Partial<LecturerTitles> & {
	id: string;
	name: string;
	username?: string | null;
	role: string;
	mustChangePassword: boolean;
};

function titlesOf({ role, titlePrefix, titleSuffix }: StoredUser): LecturerTitles {
	if (role !== 'lecturer') return NO_TITLES;
	return { titlePrefix: titlePrefix ?? null, titleSuffix: titleSuffix ?? null };
}

function toSessionUser(user: StoredUser): SessionUser {
	return {
		id: user.id,
		username: user.username ?? '',
		name: user.name,
		...titlesOf(user),
		role: user.role as UserRole,
		mustChangePassword: user.mustChangePassword
	};
}

export function storedPasswordHash(passwordKey: string): Promise<string> {
	return hashPasswordKey(serverSecret(), passwordKey);
}

export function checkPassword(username: string, passwordKey: string): Promise<VerifiedUser | null> {
	const secret = serverSecret();
	return attemptPassword({
		username: normalizeUsername(username),
		now: new Date(),
		check: (storedHash) => verifyPasswordKey(secret, passwordKey, storedHash ?? UNUSED_HASH)
	});
}

export async function signIn(username: string, passwordKey: string): Promise<OpenedSession> {
	const user = await checkPassword(username, passwordKey);
	const session = user && (await openSession(user, await storedPasswordHash(passwordKey)));
	if (!session) {
		throw new ApiError({
			status: HTTP_STATUS.UNAUTHORIZED,
			code: 'invalid_credentials',
			message: 'Username or password is incorrect, or the account is locked'
		});
	}
	return session;
}

async function endOutdatedSession(
	sessionId: string,
	userId: string,
	passwordHash: string
): Promise<boolean> {
	const isOutdated = not(isCurrentPasswordHash(userId, passwordHash));
	const ended = await getDb()
		.delete(sessions)
		.where(and(eq(sessions.id, sessionId), isOutdated))
		.returning({ id: sessions.id });
	return ended.length > 0;
}

export async function openSession(
	user: VerifiedUser,
	verifiedHash: string
): Promise<OpenedSession | null> {
	const { headers, response } = await getAuth().api.createVerifiedSession({
		body: user,
		returnHeaders: true
	});
	if (await endOutdatedSession(response.sessionId, user.id, verifiedHash)) return null;
	return { user: toSessionUser(user), cookies: headers.getSetCookie() };
}

async function readSessionCookie(requestHeaders: Headers): Promise<SessionLookup> {
	if (!requestHeaders.has('cookie')) return { user: null, cookies: [] };
	const { headers, response } = await getAuth().api.getSession({
		headers: cookieOnly(requestHeaders),
		returnHeaders: true
	});
	return { user: response ? toSessionUser(response.user) : null, cookies: headers.getSetCookie() };
}

export function lookUpSession(requestHeaders: Headers): Promise<SessionLookup> {
	let lookup = sessionLookups.get(requestHeaders);
	if (!lookup) {
		lookup = readSessionCookie(requestHeaders);
		sessionLookups.set(requestHeaders, lookup);
	}
	return lookup;
}

export async function requireSession(requestHeaders: Headers): Promise<SessionUser> {
	const { user } = await lookUpSession(requestHeaders);
	if (!user) {
		throw new ApiError({
			status: HTTP_STATUS.UNAUTHORIZED,
			code: 'unauthenticated',
			message: 'Sign in is required'
		});
	}
	return user;
}

export async function signOut(requestHeaders: Headers): Promise<string[]> {
	const { headers } = await getAuth().api.endVerifiedSession({
		headers: cookieOnly(requestHeaders),
		returnHeaders: true
	});
	return headers.getSetCookie();
}

export async function revokeSessions(userId: string): Promise<void> {
	await getDb().delete(sessions).where(eq(sessions.userId, userId));
}

export function assertSameOrigin(request: Request, url: URL): void {
	const origin = request.headers.get('origin');
	if (origin !== null && origin !== url.origin) {
		throw new ApiError({
			status: HTTP_STATUS.FORBIDDEN,
			code: 'cross_site_request',
			message: 'Requests from another site are not allowed'
		});
	}
}
