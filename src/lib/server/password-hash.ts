import { bytesToHex, hexToBytes, isPasswordKey } from '#lib/password-key.ts';

const HMAC = { name: 'HMAC', hash: 'SHA-256' } as const;

function importSecret(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
	return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), HMAC, false, [usage]);
}

export async function hashPasswordKey(secret: string, passwordKey: string): Promise<string> {
	const key = await importSecret(secret, 'sign');
	return bytesToHex(await crypto.subtle.sign(HMAC.name, key, hexToBytes(passwordKey)));
}

export async function verifyPasswordKey(
	secret: string,
	passwordKey: string,
	storedHash: string
): Promise<boolean> {
	if (!isPasswordKey(storedHash)) return false;
	const key = await importSecret(secret, 'verify');
	return crypto.subtle.verify(HMAC.name, key, hexToBytes(storedHash), hexToBytes(passwordKey));
}
