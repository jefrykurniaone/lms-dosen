import { manageSection } from '#lib/server/access.ts';
import { listScoreChanges, readChangedStudent } from '#lib/server/score-changes.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, url, params }) => {
	const { section } = await manageSection(request.headers, params.sectionId);
	const changes = await listScoreChanges(section.id, readChangedStudent(url.searchParams));
	return Response.json({ changes });
};
