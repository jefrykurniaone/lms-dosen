import { env } from 'cloudflare:workers';
import { isPasswordKey } from '#lib/password-key.ts';
import { ApiError, readJson, validationFailed, type ApiErrorField } from '#lib/server/api-error.ts';
import { assertSameOrigin, storedPasswordHash } from '#lib/server/auth.ts';
import { isSetupToken, redeemSetupLink } from '#lib/server/setup-links.ts';
import { isValidUsername, normalizeUsername } from '#lib/username.ts';
import type { RequestHandler } from './$types';

type Redemption = { token: string; username: string; passwordKey: string };

const CREATED = 201;

function readRedemption(body: unknown): Redemption {
	const { token, username, passwordKey } = (body ?? {}) as Record<string, unknown>;
	const normalized = typeof username === 'string' ? normalizeUsername(username) : '';
	const fields: ApiErrorField[] = [];
	if (!isSetupToken(token)) fields.push({ field: 'token', code: 'invalid' });
	if (!isValidUsername(normalized)) fields.push({ field: 'username', code: 'invalid' });
	if (!isPasswordKey(passwordKey)) fields.push({ field: 'passwordKey', code: 'invalid' });
	if (!isSetupToken(token) || !isPasswordKey(passwordKey) || fields.length > 0) {
		throw validationFailed(fields);
	}
	return { token, username: normalized, passwordKey };
}

export const POST: RequestHandler = async ({ request, url }) => {
	assertSameOrigin(request, url);
	const { token, username, passwordKey } = readRedemption(await readJson(request));
	const isRedeemed = await redeemSetupLink(env.DB, {
		token,
		username,
		passwordHash: await storedPasswordHash(passwordKey),
		now: new Date()
	});
	if (!isRedeemed) {
		throw new ApiError({
			status: 404,
			code: 'setup_link_invalid',
			message: 'Setup link is unknown, expired or already used'
		});
	}
	return Response.json({ username }, { status: CREATED, headers: { 'cache-control': 'no-store' } });
};
