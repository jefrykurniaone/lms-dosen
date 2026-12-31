import { describe, expect, it } from 'vitest';
import { letterOf, rubricIndexOf } from '#lib/scoring/grades.ts';

const RUBRIC_MINIMUMS = [0, 2000, 4100, 6100, 8100];
const LETTER_GRADES = [
	{ name: 'A', minimum: 8000 },
	{ name: 'B', minimum: 7000 },
	{ name: 'C', minimum: 6000 },
	{ name: 'D', minimum: 5000 },
	{ name: 'E', minimum: 0 }
];

describe('rubricIndexOf', () => {
	it.each([
		[0, 0],
		[1999, 0],
		[2000, 1],
		[4050, 1],
		[4099, 1],
		[4100, 2],
		[6099, 2],
		[6100, 3],
		[8099, 3],
		[8100, 4],
		[10_000, 4]
	])('puts %d in grade %d', (value, expected) => {
		expect(rubricIndexOf(value, RUBRIC_MINIMUMS)).toBe(expected);
	});
});

describe('letterOf', () => {
	it.each([
		[10_000, 'A'],
		[8000, 'A'],
		[7999, 'B'],
		[7000, 'B'],
		[6999, 'C'],
		[6000, 'C'],
		[5999, 'D'],
		[5000, 'D'],
		[4999, 'E'],
		[0, 'E']
	])('gives %d the letter %s', (finalScore, expected) => {
		expect(letterOf(finalScore, LETTER_GRADES)).toBe(expected);
	});

	it('fails when no letter grade starts at 0', () => {
		expect(() => letterOf(4999, LETTER_GRADES.slice(0, -1))).toThrow('4999');
	});
});
