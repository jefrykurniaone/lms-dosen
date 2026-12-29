import { requireLecturer } from '#lib/server/access.ts';
import { readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { createTerm, listTerms, readTermInput } from '#lib/server/catalog.ts';
import type { RequestHandler } from './$types';

const CREATED = 201;

export const GET: RequestHandler = async ({ request }) => {
	await requireLecturer(request.headers);
	return Response.json({ terms: await listTerms() });
};

export const POST: RequestHandler = async ({ request, url }) => {
	assertSameOrigin(request, url);
	await requireLecturer(request.headers);
	const term = await createTerm(readTermInput(await readJson(request)));
	return Response.json({ term }, { status: CREATED });
};
