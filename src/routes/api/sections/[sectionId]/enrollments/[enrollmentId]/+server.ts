import { manageSection } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { changeEnrollmentStatus, readStatusChange } from '#lib/server/enrollment-status.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const status = readStatusChange(await readJson(request));
	const enrollment = await changeEnrollmentStatus(section, params.enrollmentId, status);
	return Response.json({ enrollment });
};
