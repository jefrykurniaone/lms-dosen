import { manageSection } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { saveGroupScore } from '#lib/server/group-score-writes.ts';
import { readScoreValue } from '#lib/server/score-writes.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { user, section } = await manageSection(request.headers, params.sectionId);
	const { assessmentId, groupId } = params;
	const value = readScoreValue(await readJson(request));
	const cell = { sectionId: section.id, assessmentId, groupId };
	return Response.json({ groupScore: await saveGroupScore(cell, value, user.id) });
};
