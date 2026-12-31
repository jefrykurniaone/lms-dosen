import { manageSection } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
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
