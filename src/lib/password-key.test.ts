import { describe, expect, it } from 'vitest';
import { derivePasswordKey, isPasswordKey, PASSWORD_KEY_ITERATIONS } from '#lib/password-key.ts';

const USERNAME = 'dosen.contoh';
const PASSWORD = 'Kopi-Tubruk-2026';
const EXPECTED_KEY = '1523c35e55267a8808fedf63d6747a40bbfdb1660acb981ab9ac22e2806095fb';

describe('derivePasswordKey', () => {
	it('runs 600,000 iterations', () => {
		expect(PASSWORD_KEY_ITERATIONS).toBe(600_000);
	});

	it('matches the value computed by an independent PBKDF2-SHA256', async () => {
		expect(await derivePasswordKey(PASSWORD, USERNAME)).toBe(EXPECTED_KEY);
	});

	it('gives the same key however the username was typed', async () => {
		expect(await derivePasswordKey(PASSWORD, '  Dosen.Contoh ')).toBe(EXPECTED_KEY);
	});

	it('gives another key for another username', async () => {
		expect(await derivePasswordKey(PASSWORD, 'dosen.lain')).not.toBe(EXPECTED_KEY);
	});

	it('gives another key for another password', async () => {
		expect(await derivePasswordKey(`${PASSWORD} `, USERNAME)).not.toBe(EXPECTED_KEY);
	});

	it('treats compatibility forms of a character as the same password', async () => {
		expect(await derivePasswordKey('ｋｏｐｉ①', USERNAME)).toBe(
			await derivePasswordKey('kopi1', USERNAME)
		);
	});
});

describe('isPasswordKey', () => {
	it('accepts 64 lowercase hex characters', () => {
		expect(isPasswordKey(EXPECTED_KEY)).toBe(true);
	});

	it.each([
		EXPECTED_KEY.toUpperCase(),
		EXPECTED_KEY.slice(1),
		`${EXPECTED_KEY}0`,
		`${EXPECTED_KEY.slice(0, -1)}g`,
		`${EXPECTED_KEY}\n`,
		'',
		PASSWORD,
		null,
		undefined,
		42
	])('rejects %j', (value) => {
		expect(isPasswordKey(value)).toBe(false);
	});
});
