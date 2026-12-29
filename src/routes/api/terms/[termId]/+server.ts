import { requireLecturer } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { changeTerm, deleteTerm, readTermChange } from '#lib/server/catalog.ts';
import type { RequestHandler } from './$types';

const NO_CONTENT = 204;

export const PATCH: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	await requireLecturer(request.headers);
	const term = await changeTerm(params.termId, readTermChange(await readJson(request)));
	return Response.json({ term });
};

export const DELETE: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	await requireLecturer(request.headers);
	await deleteTerm(params.termId);
	return new Response(null, { status: NO_CONTENT });
};
