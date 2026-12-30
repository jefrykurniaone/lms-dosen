import { normalizeUsername } from '#lib/username.ts';

export const PASSWORD_KEY_ITERATIONS = 600_000;

const KEY_BITS = 256;
const SALT_PREFIX = 'lms-dosen:password-key:v1:';
const UNICODE_FORM = 'NFKC';
const HEX_RADIX = 16;
const HEX_BYTE_LENGTH = 2;
const PASSWORD_KEY = /^[0-9a-f]{64}$/;

export function bytesToHex(bytes: ArrayBuffer): string {
	return Array.from(new Uint8Array(bytes), (byte) =>
		byte.toString(HEX_RADIX).padStart(HEX_BYTE_LENGTH, '0')
	).join('');
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(hex.length / HEX_BYTE_LENGTH);
	for (let index = 0; index < bytes.length; index += 1) {
		const start = index * HEX_BYTE_LENGTH;
		bytes[index] = Number.parseInt(hex.slice(start, start + HEX_BYTE_LENGTH), HEX_RADIX);
	}
	return bytes;
}

export function isPasswordKey(value: unknown): value is string {
	return typeof value === 'string' && PASSWORD_KEY.test(value);
}

export async function derivePasswordKey(password: string, username: string): Promise<string> {
	const encoder = new TextEncoder();
	const material = await crypto.subtle.importKey(
		'raw',
		encoder.encode(password.normalize(UNICODE_FORM)),
		'PBKDF2',
		false,
		['deriveBits']
	);
	const bits = await crypto.subtle.deriveBits(
		{
			name: 'PBKDF2',
			hash: 'SHA-256',
			salt: encoder.encode(SALT_PREFIX + normalizeUsername(username)),
			iterations: PASSWORD_KEY_ITERATIONS
		},
		material,
		KEY_BITS
	);
	return bytesToHex(bits);
}
