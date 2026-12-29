import { requireLecturer } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { deleteProgram, readNameInput, renameProgram } from '#lib/server/catalog.ts';
import type { RequestHandler } from './$types';

const NO_CONTENT = 204;

export const PATCH: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	await requireLecturer(request.headers);
	const program = await renameProgram(params.programId, readNameInput(await readJson(request)));
	return Response.json({ program });
};

export const DELETE: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	await requireLecturer(request.headers);
	await deleteProgram(params.programId);
	return new Response(null, { status: NO_CONTENT });
};
