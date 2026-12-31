import { manageSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { deleteGroup, renameGroup } from '#lib/server/assignment-groups.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { readNameInput } from '#lib/server/catalog.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const target = { sectionId: section.id, assignmentId: params.assignmentId };
	const input = readNameInput(await readJson(request));
	return Response.json({ group: await renameGroup(target, params.groupId, input) });
};

export const DELETE: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const target = { sectionId: section.id, assignmentId: params.assignmentId };
	await deleteGroup(target, params.groupId);
	return new Response(null, { status: HTTP_STATUS.NO_CONTENT });
};
