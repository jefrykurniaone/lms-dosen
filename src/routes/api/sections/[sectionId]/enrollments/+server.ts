import { manageSection } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { listEnrollments, readListedStatus } from '#lib/server/enrollment-status.ts';
import { enrollStudents, readEnrollmentBatch } from '#lib/server/enrollments.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, url, params }) => {
	const { section } = await manageSection(request.headers, params.sectionId);
	const status = readListedStatus(url.searchParams);
	return Response.json({ enrollments: await listEnrollments(section, status) });
};

export const POST: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const batch = readEnrollmentBatch(await readJson(request));
	return Response.json({ results: await enrollStudents(section, batch) });
};
