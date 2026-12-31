import { manageSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { copyGroups, readCopySource } from '#lib/server/group-copies.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const target = { sectionId: section.id, assignmentId: params.assignmentId };
	const copy = await copyGroups(target, readCopySource(await readJson(request)));
	return Response.json(copy, { status: HTTP_STATUS.CREATED });
};
