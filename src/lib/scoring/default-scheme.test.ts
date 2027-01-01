import { describe, expect, it } from 'vitest';
import { defaultScheme } from '#lib/scoring/default-scheme.ts';
import { schemeProblems } from '#lib/scoring/scheme-rules.ts';

const NAMES = {
	assignments: 'Tugas',
	quizzes: 'Kuis',
	participation: 'Keaktifan',
	midterm: 'UTS',
	finalExam: 'UAS'
};

describe('defaultScheme', () => {
	it('proposes the five components of the spec as new ones', () => {
		expect(defaultScheme(NAMES).components).toEqual([
			{ id: null, name: 'Tugas', weight: 2500 },
			{ id: null, name: 'Kuis', weight: 1500 },
			{ id: null, name: 'Keaktifan', weight: 1000 },
			{ id: null, name: 'UTS', weight: 2000 },
			{ id: null, name: 'UAS', weight: 3000 }
		]);
	});

	it('proposes the rubric minimums and letter grades of the spec', () => {
		const { rubricMinimums, letterGrades } = defaultScheme(NAMES);

		expect(rubricMinimums).toEqual([0, 2000, 4100, 6100, 8100]);
		expect(letterGrades.map(({ name, minimum }) => `${name} ${minimum}`)).toEqual([
			'A 8000',
			'B 7000',
			'C 6000',
			'D 5000',
			'E 0'
		]);
	});

	it('can be saved as it is', () => {
		expect(schemeProblems(defaultScheme(NAMES))).toEqual([]);
	});

	it('answers a copy that a form can change', () => {
		const first = defaultScheme(NAMES);
		first.rubricMinimums[1] = 1;
		first.letterGrades[0]!.minimum = 1;

		expect(defaultScheme(NAMES).rubricMinimums[1]).toBe(2000);
		expect(defaultScheme(NAMES).letterGrades[0]!.minimum).toBe(8000);
	});
});
