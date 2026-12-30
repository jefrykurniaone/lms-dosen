import { manageSection } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { previewStudents, readStudentNumbers } from '#lib/server/enrollments.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const studentNumbers = readStudentNumbers(await readJson(request));
	return Response.json({ students: await previewStudents(section, studentNumbers) });
};
