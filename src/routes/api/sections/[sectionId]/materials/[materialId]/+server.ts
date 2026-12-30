import { manageSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import {
	changeMaterial,
	deleteMaterial,
	readMaterialChange
} from '#lib/server/material-changes.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { user, section } = await manageSection(request.headers, params.sectionId);
	const change = readMaterialChange(await readJson(request));
	const material = await changeMaterial(user.id, section.id, params.materialId, change);
	return Response.json({ material });
};

export const DELETE: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	await deleteMaterial(section.id, params.materialId);
	return new Response(null, { status: HTTP_STATUS.NO_CONTENT });
};
