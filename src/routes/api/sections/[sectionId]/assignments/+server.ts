import { manageSection, openSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { readAssignmentInput } from '#lib/server/assignment-input.ts';
import { createAssignment, listAssignments } from '#lib/server/assignments.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, params }) => {
	const { section } = await openSection(request.headers, params.sectionId);
	return Response.json({ assignments: await listAssignments(section.id) });
};

export const POST: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { user, section } = await manageSection(request.headers, params.sectionId);
	const input = readAssignmentInput(await readJson(request), new Date());
	const assignment = await createAssignment(user.id, section.id, input);
	return Response.json({ assignment }, { status: HTTP_STATUS.CREATED });
};
