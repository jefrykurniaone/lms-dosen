import { listOpenSections, requireLecturer } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { createSection, readSectionInput } from '#lib/server/sections.ts';
import type { RequestHandler } from './$types';

const CREATED = 201;

export const GET: RequestHandler = async ({ request }) => {
	return Response.json({ sections: await listOpenSections(request.headers) });
};

export const POST: RequestHandler = async ({ request, url }) => {
	assertSameOrigin(request, url);
	const lecturer = await requireLecturer(request.headers);
	const section = await createSection(lecturer, readSectionInput(await readJson(request)));
	return Response.json({ section }, { status: CREATED });
};
