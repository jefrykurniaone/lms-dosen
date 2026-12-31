import { manageSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import {
	linkAssessment,
	readAssessmentId,
	unlinkAssessment
} from '#lib/server/assessment-links.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const target = { sectionId: section.id, assignmentId: params.assignmentId };
	const link = await linkAssessment(target, readAssessmentId(await readJson(request)));
	return Response.json({ link });
};

export const DELETE: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	await unlinkAssessment({ sectionId: section.id, assignmentId: params.assignmentId });
	return new Response(null, { status: HTTP_STATUS.NO_CONTENT });
};
