import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin, requireSession } from '#lib/server/auth.ts';
import { changePassword, readPasswordChange } from '#lib/server/password-changes.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url }) => {
	assertSameOrigin(request, url);
	const signedIn = await requireSession(request.headers);
	const change = readPasswordChange(await readJson(request));
	const { user, cookies } = await changePassword(signedIn, change);
	const headers = new Headers({ 'cache-control': 'no-store' });
	for (const cookie of cookies) headers.append('set-cookie', cookie);
	return Response.json({ user }, { headers });
};
