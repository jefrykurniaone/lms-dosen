import { manageSection } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { enrollStudents, listEnrollments, readEnrollmentBatch } from '#lib/server/enrollments.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, params }) => {
	const { section } = await manageSection(request.headers, params.sectionId);
	return Response.json({ enrollments: await listEnrollments(section) });
};

export const POST: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const batch = readEnrollmentBatch(await readJson(request));
	return Response.json({ results: await enrollStudents(section, batch) });
};
