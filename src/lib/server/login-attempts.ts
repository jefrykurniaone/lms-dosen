import { and, eq, exists, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { getDb } from '#lib/server/db/client.ts';
import { accounts, users } from '#lib/server/db/schema.ts';

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_DURATION_MS = 15 * 60 * 1000;
export const CREDENTIAL_PROVIDER = 'credential';

const FIRST_ATTEMPT = 1;

type PasswordCheck = (storedHash: string | null) => Promise<boolean>;

type AttemptInput = { username: string; now: Date; check: PasswordCheck };

const VERIFIED_USER = {
	id: users.id,
	name: users.name,
	titlePrefix: users.titlePrefix,
	titleSuffix: users.titleSuffix,
	email: users.email,
	emailVerified: users.emailVerified,
	image: users.image,
	username: users.username,
	displayUsername: users.displayUsername,
	role: users.role,
	mustChangePassword: users.mustChangePassword,
	createdAt: users.createdAt,
	updatedAt: users.updatedAt
};

export type VerifiedUser = Pick<typeof users.$inferSelect, keyof typeof VERIFIED_USER>;

async function recordAttempt(username: string, now: Date) {
	const lockEnd = now.getTime() + LOCK_DURATION_MS;
	const attemptNumber = sql<number>`case when ${users.lockedUntil} is null then ${users.failedLoginAttempts} + 1 else ${FIRST_ATTEMPT} end`;
	const lockedUntil = sql<Date | null>`case when ${users.lockedUntil} is null and ${users.failedLoginAttempts} + 1 >= ${MAX_FAILED_ATTEMPTS} then ${lockEnd} else null end`;
	const storedHash = sql<
		string | null
	>`(select accounts.password from accounts where accounts.user_id = users.id and accounts.provider_id = ${CREDENTIAL_PROVIDER})`;

	const [attempt] = await getDb()
		.update(users)
		.set({ failedLoginAttempts: attemptNumber, lockedUntil })
		.where(
			and(eq(users.username, username), or(isNull(users.lockedUntil), lte(users.lockedUntil, now)))
		)
		.returning({ ...VERIFIED_USER, attemptNumber: users.failedLoginAttempts, storedHash });
	if (!attempt) return null;

	const { attemptNumber: recordedNumber, storedHash: recordedHash, ...user } = attempt;
	return { user, attemptNumber: recordedNumber, storedHash: recordedHash };
}

async function forgiveAttempts(userId: string, attemptNumber: number) {
	const remaining = sql<number>`${users.failedLoginAttempts} - ${attemptNumber}`;
	await getDb()
		.update(users)
		.set({
			failedLoginAttempts: sql`max(${remaining}, 0)`,
			lockedUntil: sql`case when ${remaining} >= ${MAX_FAILED_ATTEMPTS} then ${users.lockedUntil} else null end`
		})
		.where(eq(users.id, userId));
}

export async function attemptPassword({
	username,
	now,
	check
}: AttemptInput): Promise<VerifiedUser | null> {
	const attempt = await recordAttempt(username, now);
	const isCorrect = await check(attempt?.storedHash ?? null);
	if (!attempt || attempt.storedHash === null || !isCorrect) return null;

	await forgiveAttempts(attempt.user.id, attempt.attemptNumber);
	return attempt.user;
}

export function isCurrentPasswordHash(userId: string, passwordHash: string): SQL {
	const isCredentialWithHash = and(
		eq(accounts.userId, userId),
		eq(accounts.providerId, CREDENTIAL_PROVIDER),
		eq(accounts.password, passwordHash)
	);
	return exists(
		getDb()
			.select({ found: sql`1` })
			.from(accounts)
			.where(isCredentialWithHash)
	);
}

export async function clearLoginLock(userId: string): Promise<void> {
	await getDb()
		.update(users)
		.set({ failedLoginAttempts: 0, lockedUntil: null })
		.where(eq(users.id, userId));
}
