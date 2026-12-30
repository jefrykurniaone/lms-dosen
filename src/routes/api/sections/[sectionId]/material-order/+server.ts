import { manageSection } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { readMaterialOrder, reorderMaterials } from '#lib/server/material-changes.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { section } = await manageSection(request.headers, params.sectionId);
	const materialIds = readMaterialOrder(await readJson(request));
	return Response.json({ materials: await reorderMaterials(section.id, materialIds) });
};
