import { manageSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import {
	placeStudent,
	readMembershipGroup,
	removeFromGroup
} from '#lib/server/group-memberships.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const target = { sectionId: section.id, assignmentId: params.assignmentId };
	const groupId = readMembershipGroup(await readJson(request));
	const membership = await placeStudent(target, params.studentId, groupId);
	return Response.json({ membership });
};

export const DELETE: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const target = { sectionId: section.id, assignmentId: params.assignmentId };
	await removeFromGroup(target, params.studentId);
	return new Response(null, { status: HTTP_STATUS.NO_CONTENT });
};
