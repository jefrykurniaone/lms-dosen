import { manageSection, openSection } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { readAssignmentChange } from '#lib/server/assignment-input.ts';
import { changeAssignment, findAssignment } from '#lib/server/assignments.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, params }) => {
	const { section } = await openSection(request.headers, params.sectionId);
	const assignment = await findAssignment(section.id, params.assignmentId);
	return Response.json({ assignment });
};

export const PATCH: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { user, section } = await manageSection(request.headers, params.sectionId);
	const change = readAssignmentChange(await readJson(request));
	const assignment = await changeAssignment(user.id, section.id, params.assignmentId, change);
	return Response.json({ assignment });
};
