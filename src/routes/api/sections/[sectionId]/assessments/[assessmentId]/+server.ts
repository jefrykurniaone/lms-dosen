import { manageSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { deleteAssessment, readScoreCount } from '#lib/server/assessment-removal.ts';
import { changeAssessment, readAssessmentChange } from '#lib/server/assessments.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const change = readAssessmentChange(await readJson(request));
	const assessment = await changeAssessment(section.id, params.assessmentId, change);
	return Response.json({ assessment });
};

export const DELETE: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const target = { sectionId: section.id, assessmentId: params.assessmentId };
	await deleteAssessment(target, readScoreCount(url.searchParams));
	return new Response(null, { status: HTTP_STATUS.NO_CONTENT });
};
