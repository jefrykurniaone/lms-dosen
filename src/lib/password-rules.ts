import { normalizeUsername } from '#lib/username.ts';

export const MINIMUM_PASSWORD_LENGTH = 8;

export type PasswordProblem = 'too_short' | 'too_common' | 'same_as_username';

const COMMON_PASSWORDS = new Set([
	'00000000',
	'11111111',
	'11223344',
	'12341234',
	'12345678',
	'123456789',
	'1234567890',
	'123123123',
	'1q2w3e4r',
	'1qaz2wsx',
	'87654321',
	'88888888',
	'987654321',
	'aaaaaaaa',
	'abcd1234',
	'abcdefgh',
	'admin123',
	'admin1234',
	'administrator',
	'akucintakamu',
	'akusayangkamu',
	'alhamdulillah',
	'asdfasdf',
	'asdfghjk',
	'asdfghjkl',
	'assalamualaikum',
	'baseball',
	'bismillah',
	'bismillah123',
	'cintaku123',
	'computer',
	'dosen123',
	'football',
	'garuda123',
	'iloveyou',
	'indonesia',
	'indonesia123',
	'jakarta123',
	'katasandi',
	'kuliah123',
	'letmein123',
	'mahasiswa',
	'mahasiswa123',
	'merdeka45',
	'password',
	'password1',
	'password12',
	'password123',
	'passw0rd',
	'qazwsxedc',
	'qwer1234',
	'qwerty12',
	'qwerty123',
	'qwertyui',
	'qwertyuiop',
	'rahasia1',
	'rahasia123',
	'sayang123',
	'sayangku',
	'semangat',
	'starwars',
	'sunshine',
	'superman',
	'trustno1',
	'welcome1',
	'welcome123',
	'zxcvbnm1'
]);

function hasOneRepeatedCharacter(password: string): boolean {
	return new Set(password).size === 1;
}

export function passwordProblem(password: string, username = ''): PasswordProblem | null {
	if (Array.from(password).length < MINIMUM_PASSWORD_LENGTH) return 'too_short';

	const lowered = password.toLowerCase();
	if (lowered === normalizeUsername(username)) return 'same_as_username';
	if (COMMON_PASSWORDS.has(lowered) || hasOneRepeatedCharacter(lowered)) return 'too_common';
	return null;
}
