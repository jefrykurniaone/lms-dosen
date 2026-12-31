import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '#lib/api-client.ts';
import { failureCode, readSetupLink, saveLecturerTitles } from '#lib/auth-client.ts';

const TOKEN = '0123456789abcdef'.repeat(4);
const USERNAME = 'dosen.contoh';

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('saveLecturerTitles', () => {
	it('sends both titles with PUT and answers the saved user', async () => {
		const titles = { titlePrefix: 'Dr.', titleSuffix: null };
		const user = { username: USERNAME, ...titles };
		const request = vi.fn(() => Promise.resolve(Response.json({ user })));
		vi.stubGlobal('fetch', request);

		expect(await saveLecturerTitles(titles)).toEqual(user);
		expect(request).toHaveBeenCalledExactlyOnceWith(
			'/api/lecturer-profiles/mine',
			expect.objectContaining({ method: 'PUT', body: JSON.stringify(titles) })
		);
	});
});

describe('readSetupLink', () => {
	it.each([`#token=${TOKEN}&username=${USERNAME}`, `token=${TOKEN}&username=${USERNAME}`])(
		'reads the token and the username of %s',
		(fragment) => {
			expect(readSetupLink(fragment)).toEqual({ token: TOKEN, username: USERNAME });
		}
	);

	it('normalizes the username', () => {
		const fragment = `#token=${TOKEN}&username=%20Dosen.Contoh%20`;

		expect(readSetupLink(fragment)).toEqual({ token: TOKEN, username: USERNAME });
	});

	it.each([
		['nothing', ''],
		['no token', `#username=${USERNAME}`],
		['no username', `#token=${TOKEN}`],
		['a short token', `#token=${TOKEN.slice(1)}&username=${USERNAME}`],
		['a long token', `#token=${TOKEN}a&username=${USERNAME}`],
		['an uppercase token', `#token=${TOKEN.toUpperCase()}&username=${USERNAME}`],
		['a username with a space', `#token=${TOKEN}&username=dosen%20contoh`]
	])('refuses a fragment with %s', (_case, fragment) => {
		expect(readSetupLink(fragment)).toBeNull();
	});
});

describe('failureCode', () => {
	it('answers the code of an API error without logging it', () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const error = new ApiRequestError({ status: 409, code: 'in_use', message: 'Still used' });

		expect(failureCode(error)).toBe('in_use');
		expect(log).not.toHaveBeenCalled();
	});

	it.each([new TypeError('Broken answer'), 'a thrown string', null])(
		'calls %s unexpected and logs it once',
		(error) => {
			const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

			expect(failureCode(error)).toBe('unexpected');
			expect(log).toHaveBeenCalledExactlyOnceWith(error);
		}
	);
});
