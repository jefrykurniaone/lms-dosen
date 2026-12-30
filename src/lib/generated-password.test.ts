import { describe, expect, it } from 'vitest';
import { generatePassword } from '#lib/generated-password.ts';
import { passwordProblem } from '#lib/password-rules.ts';

const SAMPLES = 2000;
const CHARACTER_COUNT = 47;

describe('generatePassword', () => {
	const passwords = Array.from({ length: SAMPLES }, generatePassword);

	it('gives 12 letters and digits without look-alikes', () => {
		for (const password of passwords) {
			expect(password).toMatch(/^[A-Za-z0-9]{12}$/);
			expect(password).not.toMatch(/[0Oo1lIi2Zz5Ss8B]/);
		}
	});

	it('never repeats itself and passes the password rules', () => {
		expect(new Set(passwords).size).toBe(SAMPLES);
		expect(passwords.every((password) => passwordProblem(password, '00012345') === null)).toBe(
			true
		);
	});

	it('uses every character about equally often', () => {
		const counts = new Map<string, number>();
		for (const character of passwords.join('')) {
			counts.set(character, (counts.get(character) ?? 0) + 1);
		}
		const expected = (SAMPLES * 12) / CHARACTER_COUNT;

		expect(counts.size).toBe(CHARACTER_COUNT);
		expect(Math.min(...counts.values())).toBeGreaterThan(expected * 0.7);
		expect(Math.max(...counts.values())).toBeLessThan(expected * 1.3);
	});
});
