import { describe, expect, it } from 'vitest';
import { isValidUsername, normalizeUsername } from '#lib/username.ts';

describe('normalizeUsername', () => {
	it.each([
		['  Dosen.Contoh ', 'dosen.contoh'],
		['\tDOSEN_01\n', 'dosen_01'],
		['0012345', '0012345'],
		['dosen.contoh', 'dosen.contoh']
	])('turns %j into %j', (typed, normalized) => {
		expect(normalizeUsername(typed)).toBe(normalized);
	});

	it('gives the same result when applied twice', () => {
		const once = normalizeUsername('  Dosen.Contoh ');

		expect(normalizeUsername(once)).toBe(once);
	});
});

describe('isValidUsername', () => {
	it.each(['abc', 'dosen.contoh', 'dosen_01', '0012345', 'a'.repeat(30)])(
		'accepts %j',
		(username) => {
			expect(isValidUsername(username)).toBe(true);
		}
	);

	it.each(['', 'ab', 'a'.repeat(31), 'Dosen', 'dosen contoh', 'dosen@contoh', "dosen'--", 'dosén'])(
		'rejects %j',
		(username) => {
			expect(isValidUsername(username)).toBe(false);
		}
	);
});
