import type { ValidScheme } from '#lib/scoring/scheme-rules.ts';

export type DefaultComponentNames = {
	assignments: string;
	quizzes: string;
	participation: string;
	midterm: string;
	finalExam: string;
};

const ASSIGNMENTS_WEIGHT = 2500;
const QUIZZES_WEIGHT = 1500;
const PARTICIPATION_WEIGHT = 1000;
const MIDTERM_WEIGHT = 2000;
const FINAL_EXAM_WEIGHT = 3000;
const RUBRIC_MINIMUMS = [0, 2000, 4100, 6100, 8100];
const LETTER_GRADES = [
	{ name: 'A', minimum: 8000 },
	{ name: 'B', minimum: 7000 },
	{ name: 'C', minimum: 6000 },
	{ name: 'D', minimum: 5000 },
	{ name: 'E', minimum: 0 }
];

export function defaultScheme(names: DefaultComponentNames): ValidScheme {
	const weighted: [string, number][] = [
		[names.assignments, ASSIGNMENTS_WEIGHT],
		[names.quizzes, QUIZZES_WEIGHT],
		[names.participation, PARTICIPATION_WEIGHT],
		[names.midterm, MIDTERM_WEIGHT],
		[names.finalExam, FINAL_EXAM_WEIGHT]
	];
	return {
		components: weighted.map(([name, weight]) => ({ id: null, name, weight })),
		rubricMinimums: [...RUBRIC_MINIMUMS],
		letterGrades: LETTER_GRADES.map((letter) => ({ ...letter }))
	};
}
