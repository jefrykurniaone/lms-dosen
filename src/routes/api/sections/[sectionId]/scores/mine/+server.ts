import { openSection } from '#lib/server/access.ts';
import { readOwnScores } from '#lib/server/own-scores.ts';
import type { RequestHandler } from './$types';

const PRIVATE = { headers: { 'cache-control': 'private, no-store' } };

export const GET: RequestHandler = async ({ request, params }) => {
	const access = await openSection(request.headers, params.sectionId);
	return Response.json({ scores: await readOwnScores(access) }, PRIVATE);
};
