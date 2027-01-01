import { describe, expect, it } from 'vitest';
import type { ParallelSheet } from '#lib/scoring/parallel-sheets.ts';
import { hasImpact, impactOf, shouldCount, type SchemeChange } from '#lib/scoring/scheme-impact.ts';
import { sheetOf } from '#lib/scoring/score-sheet.ts';
import type { Scheme, SchemeAssessment } from '#lib/server/grading-schemes.ts';
import type { ScoreMap, ScoredStudent } from '#lib/server/section-scores.ts';

type Marks = Record<string, [number?, number?, number?]>;

const PUBLISHED_AT = '2030-01-01T00:00:00.000Z';
const ASSESSMENT_IDS = ['essay', 'quiz', 'exam'];
const LETTERS = [
	{ name: 'A', minimum: 8000 },
	{ name: 'B', minimum: 7000 },
	{ name: 'E', minimum: 0 }
];
const WEIGHTS = [
	{ id: 'work', weight: 5000 },
	{ id: 'test', weight: 5000 }
];

function assessment(id: string, publishedAt: string | null): SchemeAssessment {
	return { id, name: id, hasRubric: false, publishedAt, assignmentId: null };
}

function schemeOf(publishedAt: string | null = null): Scheme {
	const [essay, quiz, exam] = ASSESSMENT_IDS.map((id) => assessment(id, publishedAt));
	return {
		revision: 1,
		rubricMinimums: [0, 2000, 4100, 6100, 8100],
		letterGrades: LETTERS,
		components: [
			{ id: 'work', name: 'Work', weight: 5000, assessments: [essay!, quiz!] },
			{ id: 'test', name: 'Test', weight: 5000, assessments: [exam!] }
		]
	};
}

function studentOf(id: string): ScoredStudent {
	const status = id.startsWith('gone') ? 'removed' : 'active';
	return { id, studentNumber: id, name: id, status };
}

function scoresOf(marks: Marks): ScoreMap {
	return Object.fromEntries(
		ASSESSMENT_IDS.map((assessmentId, index) => {
			const entries = Object.entries(marks).flatMap(([studentId, values]) => {
				const value = values[index];
				return value === undefined ? [] : [[studentId, value] as const];
			});
			return [assessmentId, Object.fromEntries(entries)];
		})
	);
}

function sheetFor(name: string, marks: Marks, scheme = schemeOf()): ParallelSheet {
	const sheet = sheetOf({
		scheme,
		parallelSections: [],
		students: Object.keys(marks).map(studentOf),
		groups: [],
		scores: scoresOf(marks),
		groupScores: {}
	});
	return { section: { id: name, name }, sheet: sheet! };
}

function scheme(components: { id: string | null; weight: number }[], letters = LETTERS) {
	return {
		kind: 'scheme',
		components: components.map((row) => ({ ...row, name: 'Component' })),
		letterGrades: letters
	} satisfies SchemeChange;
}

function countsFor(change: SchemeChange, marks: Marks, current = schemeOf()) {
	const [impact] = impactOf([sheetFor('1A', marks, current)], schemeOf(), change);
	const { changedScores, changedLetters, affectedStudents, visibleStudents } = impact!;
	return { changedScores, changedLetters, affectedStudents, visibleStudents };
}

function counts(changedScores: number, changedLetters: number, affected = changedScores) {
	return { changedScores, changedLetters, affectedStudents: affected, visibleStudents: 0 };
}

const NOTHING = counts(0, 0);
const MARKS: Marks = {
	ada: [9000, 9000, 7000],
	bo: [8000, 8000, 8000],
	cy: [7000, 7000, 9000]
};

describe('impactOf', () => {
	it('counts final scores and letters that a new weight changes', () => {
		const change = scheme([
			{ id: 'work', weight: 6000 },
			{ id: 'test', weight: 4000 }
		]);

		expect(countsFor(change, MARKS)).toEqual(counts(2, 1));
	});

	it('counts a letter that a new boundary changes while the score stays', () => {
		const letters = [{ name: 'A', minimum: 8100 }, ...LETTERS.slice(1)];

		expect(countsFor(scheme(WEIGHTS, letters), MARKS)).toEqual(counts(0, 3, 3));
	});

	it('counts the students of both components when an assessment moves', () => {
		const change = { kind: 'move', assessmentId: 'quiz', componentId: 'test' } as const;
		const marks: Marks = { ada: [9000, 7000, 7000], bo: [8000, 8000, 8000] };

		expect(countsFor(change, marks)).toEqual(counts(1, 1));
	});

	it('counts who goes back to incomplete when an assessment is added', () => {
		const change = { kind: 'add', componentId: 'test' } as const;
		const marks: Marks = { ...MARKS, di: [9000, 9000] };

		expect(countsFor(change, marks)).toEqual(counts(3, 3));
	});

	it('counts everybody when a component without assessments is added', () => {
		const change = scheme([
			{ id: 'work', weight: 4000 },
			{ id: 'test', weight: 5000 },
			{ id: null, weight: 1000 }
		]);

		expect(countsFor(change, MARKS)).toEqual(counts(3, 3));
	});

	it('drops a removed component from the final score', () => {
		const current = schemeOf();
		const empty = { id: 'extra', name: 'Extra', weight: 1000, assessments: [] };
		const seen = { ...current, components: [...current.components, empty] };

		const [impact] = impactOf([sheetFor('1A', MARKS, seen)], seen, scheme(WEIGHTS));

		expect(impact).toMatchObject({ changedScores: 3, changedLetters: 3 });
	});

	it('counts nobody when the change leaves every result as it was', () => {
		const change = scheme([
			{ id: 'work', weight: 6000 },
			{ id: 'test', weight: 4000 }
		]);
		const marks: Marks = { bo: [8000, 8000, 8000], di: [9000] };

		expect(countsFor(change, marks)).toEqual(NOTHING);
		expect(hasImpact(impactOf([sheetFor('1A', marks)], schemeOf(), change))).toBe(false);
	});

	it('leaves out removed students', () => {
		const change = { kind: 'add', componentId: 'test' } as const;

		expect(countsFor(change, { gone: [9000, 9000, 9000] })).toEqual(NOTHING);
	});

	it('counts every parallel section by itself', () => {
		const sheets = [sheetFor('1A', MARKS), sheetFor('1B', { eve: [9000, 9000, 5000] })];
		const change = scheme([
			{ id: 'work', weight: 6000 },
			{ id: 'test', weight: 4000 }
		]);

		const impacts = impactOf(sheets, schemeOf(), change);

		expect(impacts.map(({ section, changedScores }) => [section.name, changedScores])).toEqual([
			['1A', 2],
			['1B', 1]
		]);
		expect(hasImpact(impacts)).toBe(true);
	});
});

describe('impactOf for students who see their final score', () => {
	const change = { kind: 'add', componentId: 'test' } as const;
	const marks: Marks = { ...MARKS, di: [9000, 9000] };

	it('counts them when every assessment is published', () => {
		const current = schemeOf(PUBLISHED_AT);

		expect(countsFor(change, marks, current)).toMatchObject({ visibleStudents: 3 });
	});

	it('counts none while one assessment is a draft', () => {
		const current = schemeOf(PUBLISHED_AT);
		current.components[1]!.assessments = [assessment('exam', null)];

		expect(countsFor(change, marks, current)).toMatchObject({
			affectedStudents: 3,
			visibleStudents: 0
		});
	});
});

describe('impactOf for a change the server refuses', () => {
	it('counts nothing when the scheme was saved elsewhere', () => {
		const change = scheme(WEIGHTS, [{ name: 'P', minimum: 0 }]);

		expect(countsFor(change, MARKS, { ...schemeOf(), revision: 2 })).toEqual(NOTHING);
	});

	it('counts nothing when a removed component still holds assessments', () => {
		expect(countsFor(scheme([{ id: 'work', weight: 10_000 }]), MARKS)).toEqual(NOTHING);
	});

	it('counts nothing when the component or the assessment is gone', () => {
		const added = { kind: 'add', componentId: 'gone' } as const;
		const moved = { kind: 'move', assessmentId: 'gone', componentId: 'test' } as const;

		expect(countsFor(added, MARKS)).toEqual(NOTHING);
		expect(countsFor(moved, MARKS)).toEqual(NOTHING);
	});
});

describe('shouldCount', () => {
	it('skips a change of names, order or spacing only', () => {
		const renamed = scheme([...WEIGHTS].reverse(), [
			{ name: ' A ', minimum: 8000 },
			...LETTERS.slice(1)
		]);
		const kept = { kind: 'move', assessmentId: 'quiz', componentId: 'work' } as const;

		expect(shouldCount(schemeOf(), renamed)).toBe(false);
		expect(shouldCount(schemeOf(), kept)).toBe(false);
	});

	it('counts a new weight, component, letter or place', () => {
		const changes: SchemeChange[] = [
			scheme([
				{ id: 'work', weight: 6000 },
				{ id: 'test', weight: 4000 }
			]),
			scheme([...WEIGHTS, { id: null, weight: 0 }]),
			scheme(WEIGHTS, [{ name: 'A+', minimum: 8000 }, ...LETTERS.slice(1)]),
			{ kind: 'move', assessmentId: 'quiz', componentId: 'test' },
			{ kind: 'add', componentId: 'work' }
		];

		expect(changes.map((change) => shouldCount(schemeOf(), change))).toEqual([
			true,
			true,
			true,
			true,
			true
		]);
	});
});
