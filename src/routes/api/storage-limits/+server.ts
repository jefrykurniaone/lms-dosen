import { STORAGE_LIMIT_BYTES, STORAGE_WARNING_BYTES } from '#lib/file-rules.ts';
import { requireLecturer } from '#lib/server/access.ts';
import { readUsedBytes } from '#lib/server/file-store.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ request }) => {
	await requireLecturer(request.headers);
	const storage = {
		usedBytes: await readUsedBytes(),
		warningBytes: STORAGE_WARNING_BYTES,
		limitBytes: STORAGE_LIMIT_BYTES
	};
	return Response.json({ storage });
};
