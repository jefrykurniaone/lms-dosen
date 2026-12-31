import { describe, expect, it } from 'vitest';
import {
	displayName,
	isTitleTooLong,
	MAXIMUM_LECTURER_TITLE_LENGTH,
	tidyTitles
} from '#lib/display-name.ts';

const NAME = 'Nama Contoh';
const NONE = { titlePrefix: null, titleSuffix: null };

describe('displayName', () => {
	it.each([
		['both titles', 'Dr.', 'M.Hum.', 'Dr. Nama Contoh, M.Hum.'],
		['a title before the name', 'Dr.', null, 'Dr. Nama Contoh'],
		['a title after the name', null, 'M.Hum.', 'Nama Contoh, M.Hum.'],
		['no title', null, null, NAME]
	])('writes the name with %s', (_case, titlePrefix, titleSuffix, expected) => {
		expect(displayName({ name: NAME, titlePrefix, titleSuffix })).toBe(expected);
	});
});

describe('tidyTitles', () => {
	it('drops extra spaces, control characters and invisible characters', () => {
		const prefix = '  Dr.\u0007\t\n  Hc.\u{200b} ';

		expect(tidyTitles(prefix, ' M.Hum.  ')).toEqual({
			titlePrefix: 'Dr. Hc.',
			titleSuffix: 'M.Hum.'
		});
	});

	it.each([', M.Hum.', ',M.Hum.', ' , , M.Hum.', 'M.Hum.'])(
		'reads the title after the name from "%s"',
		(suffix) => {
			expect(tidyTitles('', suffix).titleSuffix).toBe('M.Hum.');
		}
	);

	it('keeps the commas between two titles', () => {
		expect(tidyTitles('', 'S.S., M.Hum.').titleSuffix).toBe('S.S., M.Hum.');
	});

	it.each(['', '   ', '\u{200b}', '\u0000'])('turns an empty title %j into null', (empty) => {
		expect(tidyTitles(empty, empty)).toEqual(NONE);
	});

	it('turns a title of commas only after the name into null', () => {
		expect(tidyTitles('', ' , ').titleSuffix).toBeNull();
	});
});

describe('isTitleTooLong', () => {
	it('allows 50 characters and no more', () => {
		expect(MAXIMUM_LECTURER_TITLE_LENGTH).toBe(50);
		expect(isTitleTooLong('a'.repeat(50))).toBe(false);
		expect(isTitleTooLong('a'.repeat(51))).toBe(true);
		expect(isTitleTooLong(null)).toBe(false);
	});
});
