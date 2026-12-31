import { manageSection } from '#lib/server/access.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { fillWithZero } from '#lib/server/zero-fills.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { user, section } = await manageSection(request.headers, params.sectionId);
	const target = { sectionId: section.id, assessmentId: params.assessmentId };
	return Response.json({ filledStudents: await fillWithZero(target, user.id) });
};
