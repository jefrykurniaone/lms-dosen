import { manageSection } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { readScoreInput, saveScore } from '#lib/server/score-writes.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { user, section } = await manageSection(request.headers, params.sectionId);
	const { assessmentId, studentId } = params;
	const input = readScoreInput(await readJson(request));
	const cell = { sectionId: section.id, assessmentId, studentId };
	return Response.json({ score: await saveScore(cell, input, user.id) });
};
