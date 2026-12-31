import { manageSection } from '#lib/server/access.ts';
import { listSubmissionStatus } from '#lib/server/submission-status.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, params }) => {
	const { section } = await manageSection(request.headers, params.sectionId);
	return Response.json(await listSubmissionStatus(section, params.assignmentId));
};
