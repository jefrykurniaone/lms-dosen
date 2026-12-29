import { manageSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { readPasswordReset, resetPassword } from '#lib/server/password-resets.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const passwordKey = readPasswordReset(await readJson(request));
	await resetPassword(section, params.enrollmentId, passwordKey);
	return new Response(null, { status: HTTP_STATUS.NO_CONTENT });
};
