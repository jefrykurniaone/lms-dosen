import { and, eq, inArray } from 'drizzle-orm';
import { isPasswordKey } from '#lib/password-key.ts';
import type { SectionView } from '#lib/server/access.ts';
import { validationFailed } from '#lib/server/api-error.ts';
import { storedPasswordHash } from '#lib/server/auth.ts';
import { getDb } from '#lib/server/db/client.ts';
import { accounts, enrollments, sessions, users } from '#lib/server/db/schema.ts';
import { enrollmentNotFound } from '#lib/server/enrollment-status.ts';
import { CREDENTIAL_PROVIDER } from '#lib/server/login-attempts.ts';

export function readPasswordReset(body: unknown): string {
	const { passwordKey } = (body ?? {}) as Record<string, unknown>;
	if (!isPasswordKey(passwordKey)) {
		throw validationFailed([{ field: 'passwordKey', code: 'invalid' }]);
	}
	return passwordKey;
}

function studentToReset(section: SectionView, enrollmentId: string) {
	return getDb()
		.select({ id: enrollments.studentId })
		.from(enrollments)
		.innerJoin(users, eq(users.id, enrollments.studentId))
		.where(
			and(
				eq(enrollments.id, enrollmentId),
				eq(enrollments.sectionId, section.id),
				eq(enrollments.status, 'active'),
				eq(users.role, 'student')
			)
		);
}

export async function resetPassword(
	section: SectionView,
	enrollmentId: string,
	passwordKey: string
): Promise<void> {
	const password = await storedPasswordHash(passwordKey);
	const db = getDb();
	const updatedAt = new Date();
	const student = studentToReset(section, enrollmentId);
	const isItsCredential = and(
		eq(accounts.providerId, CREDENTIAL_PROVIDER),
		inArray(accounts.userId, student)
	);
	const unlocked = {
		mustChangePassword: true,
		failedLoginAttempts: 0,
		lockedUntil: null,
		updatedAt
	};
	const [, reset] = await db.batch([
		db.update(accounts).set({ password, updatedAt }).where(isItsCredential),
		db.update(users).set(unlocked).where(inArray(users.id, student)).returning({ id: users.id }),
		db.delete(sessions).where(inArray(sessions.userId, student))
	]);
	if (reset.length === 0) throw enrollmentNotFound();
}
