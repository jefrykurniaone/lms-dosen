import { requireLecturer } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { deleteCourse, readNameInput, renameCourse } from '#lib/server/catalog.ts';
import type { RequestHandler } from './$types';

const NO_CONTENT = 204;

export const PATCH: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	await requireLecturer(request.headers);
	const course = await renameCourse(params.courseId, readNameInput(await readJson(request)));
	return Response.json({ course });
};

export const DELETE: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	await requireLecturer(request.headers);
	await deleteCourse(params.courseId);
	return new Response(null, { status: NO_CONTENT });
};
