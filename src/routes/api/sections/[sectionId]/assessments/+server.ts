import { manageSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { createAssessment, readAssessmentInput } from '#lib/server/assessments.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const input = readAssessmentInput(await readJson(request));
	const assessment = await createAssessment(section.id, input);
	return Response.json({ assessment }, { status: HTTP_STATUS.CREATED });
};
