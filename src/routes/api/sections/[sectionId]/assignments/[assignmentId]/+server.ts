import { manageSection, openSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { readAssignmentChange } from '#lib/server/assignment-input.ts';
import { deleteAssignment, readSubmissionCount } from '#lib/server/assignment-removal.ts';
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

export const DELETE: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const target = { sectionId: section.id, assignmentId: params.assignmentId };
	await deleteAssignment(target, readSubmissionCount(url.searchParams));
	return new Response(null, { status: HTTP_STATUS.NO_CONTENT });
};
