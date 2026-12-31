import { manageSection } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { readScheme, readSchemeInput, saveScheme } from '#lib/server/grading-schemes.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, params }) => {
	const { section } = await manageSection(request.headers, params.sectionId);
	return Response.json(await readScheme(section));
};

export const PUT: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const input = readSchemeInput(await readJson(request));
	return Response.json(await saveScheme(section, input));
};
