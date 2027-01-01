import { describe, expect, it } from 'vitest';
import { formatHundredths, parseHundredths } from '#lib/scoring/score-text.ts';

const MAXIMUM = 10_000;

describe('parseHundredths', () => {
	it.each([
		['82', 8200],
		['82,5', 8250],
		['82.5', 8250],
		['80,78', 8078],
		['0,05', 5],
		['82,50', 8250],
		['0', 0],
		['100', 10_000],
		['100,00', 10_000],
		[' 82,5\t', 8250],
		['', null],
		['   ', null]
	])('reads "%s" as %s', (text, value) => {
		expect(parseHundredths(text)).toEqual({ value });
	});

	it.each(['-5', '+5', '1e1', '8,2,5', '8.2,5', '8..2', '82,', ',5', '8 2', '82%', 'abc'])(
		'rejects "%s" as invalid',
		(text) => {
			expect(parseHundredths(text)).toEqual({ problem: 'invalid' });
		}
	);

	it.each(['100,01', '101', '1000', '150,123'])('rejects "%s" as out of range', (text) => {
		expect(parseHundredths(text)).toEqual({ problem: 'out_of_range' });
	});

	it.each(['82,555', '82,500', '99,999', '100,001'])('rejects "%s" as too precise', (text) => {
		expect(parseHundredths(text)).toEqual({ problem: 'too_precise' });
	});
});

describe('formatHundredths', () => {
	it.each([
		[8200, '82', '82'],
		[8350, '83,5', '83.5'],
		[8078, '80,78', '80.78'],
		[5, '0,05', '0.05'],
		[0, '0', '0'],
		[10_000, '100', '100'],
		[123_450, '1234,5', '1234.5']
	])('writes %d without trailing zeros', (value, indonesian, english) => {
		expect(formatHundredths(value, 'id')).toBe(indonesian);
		expect(formatHundredths(value, 'en')).toBe(english);
	});

	it.each(['id', 'en'])('writes every score so that it reads back the same in "%s"', (locale) => {
		const scores = Array.from({ length: MAXIMUM + 1 }, (_, score) => score);
		const readBack = scores.map((score) => parseHundredths(formatHundredths(score, locale)));
		expect(readBack).toEqual(scores.map((value) => ({ value })));
	});
});
