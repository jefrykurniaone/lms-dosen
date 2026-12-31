import { openSection } from '#lib/server/access.ts';
import { HTTP_STATUS } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { receiveFile } from '#lib/server/file-uploads.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { user } = await openSection(request.headers, params.sectionId);
	const file = await receiveFile(user, request, url);
	return Response.json({ file }, { status: HTTP_STATUS.CREATED });
};
