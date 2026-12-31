import { requireLecturer } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { readLecturerTitles, saveLecturerTitles } from '#lib/server/lecturer-profiles.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async ({ request, url }) => {
	assertSameOrigin(request, url);
	const lecturer = await requireLecturer(request.headers);
	const titles = readLecturerTitles(await readJson(request));
	return Response.json({ user: await saveLecturerTitles(lecturer, titles) });
};
