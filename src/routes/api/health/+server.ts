import { sql } from 'drizzle-orm';
import { getDb } from '#lib/server/db/client.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	await getDb().run(sql`select 1`);
	return Response.json({ status: 'ok' });
};
