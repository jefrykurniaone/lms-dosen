import { manageSection, openSection } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { deleteSection, readSectionName, renameSection } from '#lib/server/sections.ts';
import type { RequestHandler } from './$types';

const NO_CONTENT = 204;

export const GET: RequestHandler = async ({ request, params }) => {
	const { section } = await openSection(request.headers, params.sectionId);
	return Response.json({ section });
};

export const PATCH: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const renamed = await renameSection(section, readSectionName(await readJson(request)));
	return Response.json({ section: renamed });
};

export const DELETE: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	await deleteSection(section);
	return new Response(null, { status: NO_CONTENT });
};
