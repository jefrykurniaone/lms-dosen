import { eq } from 'drizzle-orm';
import { isTitleTooLong, tidyTitles, type LecturerTitles } from '#lib/display-name.ts';
import { validationFailed, type ApiErrorField } from '#lib/server/api-error.ts';
import type { SessionUser } from '#lib/server/auth.ts';
import { getDb } from '#lib/server/db/client.ts';
import { users } from '#lib/server/db/schema.ts';

const TITLE_FIELDS = ['titlePrefix', 'titleSuffix'] as const;

function textOf(value: unknown): string {
	return typeof value === 'string' ? value : '';
}

function problemOf(sent: unknown, tidied: string | null): string | null {
	if (sent !== null && typeof sent !== 'string') return 'invalid';
	return isTitleTooLong(tidied) ? 'too_long' : null;
}

export function readLecturerTitles(body: unknown): LecturerTitles {
	const sent = (body ?? {}) as Record<string, unknown>;
	const titles = tidyTitles(textOf(sent.titlePrefix), textOf(sent.titleSuffix));
	const fields: ApiErrorField[] = TITLE_FIELDS.flatMap((field) => {
		const code = problemOf(sent[field], titles[field]);
		return code ? [{ field, code }] : [];
	});
	if (fields.length > 0) throw validationFailed(fields);
	return titles;
}

export async function saveLecturerTitles(
	lecturer: SessionUser,
	titles: LecturerTitles
): Promise<SessionUser> {
	await getDb()
		.update(users)
		.set({ ...titles, updatedAt: new Date() })
		.where(eq(users.id, lecturer.id));
	return { ...lecturer, ...titles };
}
