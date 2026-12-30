import { manageSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { createGroup, listGroups } from '#lib/server/assignment-groups.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { readNameInput } from '#lib/server/catalog.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, params }) => {
	const { section } = await manageSection(request.headers, params.sectionId);
	const target = { sectionId: section.id, assignmentId: params.assignmentId };
	return Response.json(await listGroups(target));
};

export const POST: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const target = { sectionId: section.id, assignmentId: params.assignmentId };
	const group = await createGroup(target, readNameInput(await readJson(request)));
	return Response.json({ group }, { status: HTTP_STATUS.CREATED });
};
