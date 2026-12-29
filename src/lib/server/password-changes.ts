import { and, eq } from 'drizzle-orm';
import { isPasswordKey } from '#lib/password-key.ts';
import { ApiError, validationFailed, type ApiErrorField } from '#lib/server/api-error.ts';
import {
	checkPassword,
	openSession,
	storedPasswordHash,
	type SessionUser
} from '#lib/server/auth.ts';
import { getDb } from '#lib/server/db/client.ts';
import { accounts, sessions, users } from '#lib/server/db/schema.ts';
import { CREDENTIAL_PROVIDER, isCurrentPasswordHash } from '#lib/server/login-attempts.ts';

export type PasswordChange = { currentPasswordKey: string; passwordKey: string };

const UNPROCESSABLE = 422;

export function readPasswordChange(body: unknown): PasswordChange {
	const { currentPasswordKey, passwordKey } = (body ?? {}) as Record<string, unknown>;
	const fields: ApiErrorField[] = [];
	if (!isPasswordKey(currentPasswordKey)) {
		fields.push({ field: 'currentPasswordKey', code: 'invalid' });
	}
	if (!isPasswordKey(passwordKey)) fields.push({ field: 'passwordKey', code: 'invalid' });
	if (!isPasswordKey(currentPasswordKey) || !isPasswordKey(passwordKey)) {
		throw validationFailed(fields);
	}
	if (currentPasswordKey === passwordKey) {
		throw new ApiError({
			status: UNPROCESSABLE,
			code: 'password_unchanged',
			message: 'The new password must differ from the current one',
			fields: [{ field: 'passwordKey', code: 'unchanged' }]
		});
	}
	return { currentPasswordKey, passwordKey };
}

async function replacePassword(
	userId: string,
	verifiedHash: string,
	passwordHash: string
): Promise<boolean> {
	const db = getDb();
	const updatedAt = new Date();
	const isStillVerified = isCurrentPasswordHash(userId, verifiedHash);
	const isCredential = and(
		eq(accounts.userId, userId),
		eq(accounts.providerId, CREDENTIAL_PROVIDER)
	);
	const [, , replaced] = await db.batch([
		db
			.update(users)
			.set({ mustChangePassword: false, updatedAt })
			.where(and(eq(users.id, userId), isStillVerified)),
		db.delete(sessions).where(and(eq(sessions.userId, userId), isStillVerified)),
		db
			.update(accounts)
			.set({ password: passwordHash, updatedAt })
			.where(and(isCredential, isStillVerified))
			.returning({ id: accounts.id })
	]);
	return replaced.length > 0;
}

function currentPasswordIncorrect(): ApiError {
	return new ApiError({
		status: UNPROCESSABLE,
		code: 'current_password_incorrect',
		message: 'Current password is incorrect, or the account is locked'
	});
}

export async function changePassword(
	{ username }: SessionUser,
	{ currentPasswordKey, passwordKey }: PasswordChange
): Promise<{ user: SessionUser; cookies: string[] }> {
	const verified = await checkPassword(username, currentPasswordKey);
	if (!verified) throw currentPasswordIncorrect();
	const verifiedHash = await storedPasswordHash(currentPasswordKey);
	const passwordHash = await storedPasswordHash(passwordKey);
	const isReplaced = await replacePassword(verified.id, verifiedHash, passwordHash);
	const session =
		isReplaced && (await openSession({ ...verified, mustChangePassword: false }, passwordHash));
	if (!session) throw currentPasswordIncorrect();
	return session;
}
