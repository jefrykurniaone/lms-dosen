import { manageSection, openSection } from '#lib/server/access.ts';
import { HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { createMaterial, listMaterials, readMaterialInput } from '#lib/server/materials.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request, params }) => {
	const { section } = await openSection(request.headers, params.sectionId);
	return Response.json({ materials: await listMaterials(section.id) });
};

export const POST: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { user, section } = await manageSection(request.headers, params.sectionId);
	const input = readMaterialInput(await readJson(request));
	const material = await createMaterial(user.id, section.id, input);
	return Response.json({ material }, { status: HTTP_STATUS.CREATED });
};
