import { requireLecturer } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { createProgram, listPrograms, readNameInput } from '#lib/server/catalog.ts';
import type { RequestHandler } from './$types';

const CREATED = 201;

export const GET: RequestHandler = async ({ request }) => {
	await requireLecturer(request.headers);
	return Response.json({ programs: await listPrograms() });
};

export const POST: RequestHandler = async ({ request, url }) => {
	assertSameOrigin(request, url);
	await requireLecturer(request.headers);
	const program = await createProgram(readNameInput(await readJson(request)));
	return Response.json({ program }, { status: CREATED });
};
