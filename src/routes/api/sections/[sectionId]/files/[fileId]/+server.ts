import { openSection } from '#lib/server/access.ts';
import { HTTP_STATUS } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { fileResponse, openFile } from '#lib/server/file-access.ts';
import { deleteUnusedFile } from '#lib/server/file-uploads.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, params }) => {
	return fileResponse(await openFile(request.headers, params.sectionId, params.fileId));
};

export const DELETE: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { user } = await openSection(request.headers, params.sectionId);
	await deleteUnusedFile(user, params.fileId);
	return new Response(null, { status: HTTP_STATUS.NO_CONTENT });
};
