import { describe, expect, it } from 'vitest';
import { MINIMUM_PASSWORD_LENGTH, passwordProblem } from '#lib/password-rules.ts';

describe('passwordProblem', () => {
	it('asks for at least 8 characters', () => {
		expect(MINIMUM_PASSWORD_LENGTH).toBe(8);
		expect(passwordProblem('Tujuh77')).toBe('too_short');
		expect(passwordProblem('Delapan8')).toBeNull();
	});

	it('counts an emoji as one character', () => {
		expect(passwordProblem('kopi😀😀😀')).toBe('too_short');
	});

	it.each(['password', 'PASSWORD123', '12345678', 'Qwerty123', 'bismillah', 'aaaaaaaaaa'])(
		'rejects the common password %j',
		(password) => {
			expect(passwordProblem(password)).toBe('too_common');
		}
	);

	it('rejects a password equal to the username, however it is typed', () => {
		expect(passwordProblem('0012345678', ' 0012345678 ')).toBe('same_as_username');
		expect(passwordProblem('Dosen.Contoh', 'dosen.contoh')).toBe('same_as_username');
	});

	it('accepts an uncommon password of 8 characters or more', () => {
		expect(passwordProblem('Kopi-Tubruk-2026', 'dosen.contoh')).toBeNull();
	});
});
