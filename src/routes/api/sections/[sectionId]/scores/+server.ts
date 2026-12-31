import { manageSection } from '#lib/server/access.ts';
import { readSectionScores } from '#lib/server/section-scores.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, params }) => {
	const { section } = await manageSection(request.headers, params.sectionId);
	return Response.json(await readSectionScores(section));
};
