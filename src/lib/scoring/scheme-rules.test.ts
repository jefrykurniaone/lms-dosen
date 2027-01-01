import { describe, expect, it } from 'vitest';
import {
	MAXIMUM_SCHEME_NAME_LENGTH,
	schemeDraftOf,
	schemeProblems,
	type SchemeDraft
} from '#lib/scoring/scheme-rules.ts';

type Component = Omit<SchemeDraft['components'][number], 'id'>;
type Letter = SchemeDraft['letterGrades'][number];

const VALID: SchemeDraft = {
	components: [
		{ id: 'a', name: 'Tugas', weight: 2500 },
		{ id: 'b', name: 'Kuis', weight: 1500 },
		{ id: null, name: 'Keaktifan', weight: 1000 },
		{ id: null, name: 'UTS', weight: 2000 },
		{ id: null, name: 'UAS', weight: 3000 }
	],
	rubricMinimums: [0, 2000, 4100, 6100, 8100],
	letterGrades: [
		{ name: 'A', minimum: 8000 },
		{ name: 'B', minimum: 7000 },
		{ name: 'E', minimum: 0 }
	]
};
const LONGEST_NAME = 'a'.repeat(MAXIMUM_SCHEME_NAME_LENGTH);

const ofComponents = (...components: Component[]) =>
	schemeProblems({ ...VALID, components: components.map((row) => ({ id: null, ...row })) });
const ofWeights = (...weights: (number | null)[]) =>
	ofComponents(...weights.map((weight, index) => ({ name: `Komponen ${index}`, weight })));
const ofRubric = (...rubricMinimums: (number | null)[]) =>
	schemeProblems({ ...VALID, rubricMinimums });
const ofLetters = (...letterGrades: Letter[]) => schemeProblems({ ...VALID, letterGrades });
const ofMinimums = (...minimums: (number | null)[]) =>
	ofLetters(...minimums.map((minimum, index) => ({ name: `Huruf ${index}`, minimum })));

describe('a scheme without problems', () => {
	it.each([
		['the suggested one', schemeProblems(VALID)],
		['one component with the full weight', ofWeights(10_000)],
		['the smallest weight', ofWeights(1, 9999)],
		['one letter for every score', ofMinimums(0)],
		['a letter at the highest score', ofMinimums(10_000, 9999, 0)],
		['rubric grades one hundredth apart', ofRubric(0, 1, 2, 3, 10_000)],
		['the longest name', ofComponents({ name: ` ${LONGEST_NAME} `, weight: 10_000 })]
	])('has %s', (_name, problems) => {
		expect(problems).toEqual([]);
	});
});

describe('components', () => {
	it.each([
		['none', ofComponents(), [{ field: 'components', code: 'required' }]],
		['99.99%', ofWeights(2500, 7499), [{ field: 'components', code: 'not_full' }]],
		['100.01%', ofWeights(2500, 7501), [{ field: 'components', code: 'not_full' }]],
		['no weight', ofWeights(10_000, 0), [{ field: 'components.1.weight', code: 'out_of_range' }]],
		[
			'a negative weight that makes the total right',
			ofWeights(-1, 10_001),
			[
				{ field: 'components.0.weight', code: 'out_of_range' },
				{ field: 'components.1.weight', code: 'out_of_range' }
			]
		],
		[
			'fractions of a hundredth that make the total right',
			ofWeights(0.5, 9999.5),
			[
				{ field: 'components.0.weight', code: 'invalid' },
				{ field: 'components.1.weight', code: 'invalid' }
			]
		],
		['an empty weight', ofWeights(null), [{ field: 'components.0.weight', code: 'required' }]],
		[
			'a weight that is no number',
			ofWeights(Number.NaN),
			[{ field: 'components.0.weight', code: 'invalid' }]
		]
	])('are refused with %s', (_name, problems, expected) => {
		expect(problems).toEqual(expected);
	});

	it.each(['', '  ', '\u{200B}'])('need a name that can be seen: %j', (name) => {
		expect(ofComponents({ name, weight: 10_000 })).toEqual([
			{ field: 'components.0.name', code: 'required' }
		]);
	});

	it.each(['Kuis', 'kuis', ' KUIS ', 'Ku\u{200B}is'])('refuse a twin of Kuis: %j', (name) => {
		expect(ofComponents({ name: 'Kuis', weight: 5000 }, { name, weight: 5000 })).toEqual([
			{ field: 'components.1.name', code: 'duplicate' }
		]);
	});

	it('refuse a name that is too long', () => {
		expect(ofComponents({ name: `${LONGEST_NAME}a`, weight: 10_000 })).toEqual([
			{ field: 'components.0.name', code: 'too_long' }
		]);
	});
});

describe('component ids', () => {
	it('are refused when they are empty or sent twice', () => {
		const components = ['', 'a', 'a', null, null].map((id, index) => ({
			id,
			name: `Komponen ${index}`,
			weight: 2000
		}));
		expect(schemeProblems({ ...VALID, components })).toEqual([
			{ field: 'components.0.id', code: 'invalid' },
			{ field: 'components.2.id', code: 'duplicate' }
		]);
	});
});

describe('rubric minimums', () => {
	it.each([
		['four', ofRubric(0, 2000, 4100, 6100), 'rubricMinimums', 'wrong_count'],
		['six', ofRubric(0, 1, 2, 3, 4, 5), 'rubricMinimums', 'wrong_count'],
		['a first one above 0', ofRubric(1, 2000, 4100, 6100, 8100), 'rubricMinimums.0', 'not_zero'],
		['two equal ones', ofRubric(0, 2000, 2000, 6100, 8100), 'rubricMinimums.2', 'not_ascending'],
		['a second one of 0', ofRubric(0, 0, 4100, 6100, 8100), 'rubricMinimums.1', 'not_ascending'],
		['one that falls', ofRubric(0, 2000, 4100, 4099, 8100), 'rubricMinimums.3', 'not_ascending'],
		['one above 100', ofRubric(0, 1, 2, 3, 10_001), 'rubricMinimums.4', 'out_of_range'],
		['a second one above 100', ofRubric(0, 20_000, 3, 4, 5), 'rubricMinimums.1', 'out_of_range'],
		['a fraction', ofRubric(0, 1, 2, 3.5, 4), 'rubricMinimums.3', 'invalid'],
		['an empty one', ofRubric(0, 1, 2, 3, null), 'rubricMinimums.4', 'required']
	])('are refused with %s', (_name, problems, field, code) => {
		expect(problems).toEqual([{ field, code }]);
	});
});

describe('letter grades', () => {
	it.each([
		['none', ofLetters(), 'letterGrades', 'required'],
		['a last one above 0', ofMinimums(8000, 1), 'letterGrades.1.minimum', 'not_zero'],
		['two equal ones', ofMinimums(8000, 8000, 0), 'letterGrades.1.minimum', 'not_descending'],
		['one that rises', ofMinimums(7000, 8000, 0), 'letterGrades.1.minimum', 'not_descending'],
		['two of 0', ofMinimums(8000, 0, 0), 'letterGrades.2.minimum', 'not_descending'],
		['one above 100', ofMinimums(10_001, 0), 'letterGrades.0.minimum', 'out_of_range'],
		['an empty one', ofMinimums(null, 0), 'letterGrades.0.minimum', 'required']
	])('are refused with %s', (_name, problems, field, code) => {
		expect(problems).toEqual([{ field, code }]);
	});

	it('need different names', () => {
		const letters = [
			{ name: 'A', minimum: 8000 },
			{ name: 'a ', minimum: 7000 },
			{ name: '', minimum: 0 }
		];
		expect(ofLetters(...letters)).toEqual([
			{ field: 'letterGrades.1.name', code: 'duplicate' },
			{ field: 'letterGrades.2.name', code: 'required' }
		]);
	});
});

describe('the list of problems', () => {
	it('follows the order of the form and names every problem', () => {
		const problems = schemeProblems({
			components: [
				{ id: null, name: '', weight: null },
				{ id: null, name: 'Kuis', weight: 0 }
			],
			rubricMinimums: [],
			letterGrades: []
		});
		expect(problems.map(({ field }) => field)).toEqual([
			'components.0.name',
			'components.0.weight',
			'components.1.weight',
			'rubricMinimums',
			'letterGrades'
		]);
	});
});

describe('schemeDraftOf', () => {
	it('keeps a well-formed body and trims its names', () => {
		const letterGrades = [{ name: ' A ', minimum: 0 }];
		const draft = schemeDraftOf({ ...VALID, letterGrades, revision: 1 });
		expect(draft).toEqual({ ...VALID, letterGrades: [{ name: 'A', minimum: 0 }] });
	});

	it.each([null, 'text', {}, { components: {}, rubricMinimums: 'x', letterGrades: 5 }])(
		'reads %j as an empty draft, which has problems',
		(body) => {
			const draft = schemeDraftOf(body);
			expect(draft).toEqual({ components: [], rubricMinimums: [], letterGrades: [] });
			expect(schemeProblems(draft)).toHaveLength(3);
		}
	);

	it('never turns text into a number or a missing id into a new component', () => {
		const draft = schemeDraftOf({
			components: [{ id: null, name: 5, weight: '10000' }, { name: 'Kuis' }, null],
			rubricMinimums: [0, '2000', 4100, 6100, 8100],
			letterGrades: [{ name: 'A', minimum: false }]
		});
		expect(schemeProblems(draft)).toEqual([
			{ field: 'components.0.name', code: 'required' },
			{ field: 'components.0.weight', code: 'invalid' },
			{ field: 'components.1.id', code: 'invalid' },
			{ field: 'components.1.weight', code: 'required' },
			{ field: 'components.2.id', code: 'invalid' },
			{ field: 'components.2.name', code: 'required' },
			{ field: 'components.2.weight', code: 'required' },
			{ field: 'rubricMinimums.1', code: 'invalid' },
			{ field: 'letterGrades.0.minimum', code: 'invalid' }
		]);
	});
});
