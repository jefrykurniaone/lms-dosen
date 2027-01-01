import { describe, expect, it } from 'vitest';
import { summarize, type ComponentValues } from '#lib/scoring/final-score.ts';

const TUGAS = { weight: 2500, values: [8200, 8500] };
const KUIS = { weight: 1500, values: [7800, 9000] };
const KEAKTIFAN = { weight: 1000, values: [8800] };
const UTS = { weight: 2000, values: [7400] };
const UAS = { weight: 3000, values: [7900] };

const UNEVEN_WEIGHTS = [2333, 1667, 1111, 1999, 1389, 901, 600];

function oneDifferent(weight: number, count: number, first: number): ComponentValues {
	return { weight, values: [first, ...Array.from({ length: count - 1 }, () => 9000)] };
}

function everyScoreIs(score: number): ComponentValues[] {
	return UNEVEN_WEIGHTS.map((weight, index) => ({
		weight,
		values: Array.from({ length: index + 1 }, () => score)
	}));
}

describe('summarize', () => {
	it('adds the weighted component means and rounds the sum half up', () => {
		expect(summarize([TUGAS, KUIS, KEAKTIFAN, UTS, UAS])).toEqual({
			componentScores: [8350, 8400, 8800, 7400, 7900],
			finalScore: 8078,
			collected: { points: 8078, weight: 10_000 }
		});
	});

	it.each([
		['no assessment', []],
		['one empty score', [null]],
		['one empty score beside a filled one', [7900, null]]
	])('leaves the final score open for a component with %s', (_, values) => {
		expect(summarize([TUGAS, KUIS, KEAKTIFAN, UTS, { weight: 3000, values }])).toEqual({
			componentScores: [8350, 8400, 8800, 7400, null],
			finalScore: null,
			collected: { points: 5708, weight: 7000 }
		});
	});

	it('has no final score without components', () => {
		expect(summarize([])).toEqual({
			componentScores: [],
			finalScore: null,
			collected: { points: 0, weight: 0 }
		});
	});

	it('rounds a component score half up for display', () => {
		const components = [
			{ weight: 2000, values: [8000, 8001] },
			{ weight: 3000, values: [8000, 8000, 8001] },
			{ weight: 5000, values: [8000, 8001, 8001] }
		];
		expect(summarize(components).componentScores).toEqual([8001, 8000, 8001]);
	});

	it.each([
		{ expected: 8000, means: 'rounded up', first: [8000, 8001], second: 8000, weight: 5000 },
		{
			expected: 8001,
			means: 'rounded down',
			first: [8000, 8000, 8000, 8001, 8001],
			second: 8002,
			weight: 9000
		}
	])(
		'never uses a component score that was $means for display',
		({ expected, first, second, weight }) => {
			const components = [
				{ weight, values: first },
				{ weight: 10_000 - weight, values: [second] }
			];
			expect(summarize(components).finalScore).toBe(expected);
		}
	);

	it('rounds an exact half up where floating point falls just below it', () => {
		const components = [
			{ weight: 2500, values: [7350, 9350, 9150] },
			{ weight: 1500, values: [7400, 7950, 8350] },
			{ weight: 1000, values: [7200, 8600] },
			{ weight: 2000, values: [8600, 8850, 7500] },
			{ weight: 3000, values: [7450] }
		];
		expect(summarize(components).finalScore).toBe(8028);
	});

	it('rounds down just below a half where floating point reaches it', () => {
		const components = [
			oneDifferent(2101, 19, 8743),
			oneDifferent(1503, 17, 8515),
			oneDifferent(1101, 16, 9405),
			oneDifferent(1903, 13, 9709),
			oneDifferent(1297, 11, 8151),
			oneDifferent(899, 9, 8267),
			oneDifferent(697, 7, 9689),
			oneDifferent(499, 5, 8693)
		];
		expect(summarize(components).finalScore).toBe(8992);
	});

	it.each([0, 10_000])('keeps %d when every score is %d', (score) => {
		expect(summarize(everyScoreIs(score))).toEqual({
			componentScores: UNEVEN_WEIGHTS.map(() => score),
			finalScore: score,
			collected: { points: score, weight: 10_000 }
		});
	});
});
