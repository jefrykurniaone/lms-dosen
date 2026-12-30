import { requireLecturer } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { createCourse, listCourses, readCourseInput } from '#lib/server/catalog.ts';
import type { RequestHandler } from './$types';

const CREATED = 201;

export const GET: RequestHandler = async ({ request }) => {
	await requireLecturer(request.headers);
	return Response.json({ courses: await listCourses() });
};

export const POST: RequestHandler = async ({ request, url }) => {
	assertSameOrigin(request, url);
	await requireLecturer(request.headers);
	const course = await createCourse(readCourseInput(await readJson(request)));
	return Response.json({ course }, { status: CREATED });
};
