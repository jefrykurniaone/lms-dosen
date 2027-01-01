import { describe, expect, it } from 'vitest';
import {
	averageOf,
	cellOf,
	classValuesOf,
	columnsOf,
	emptyCountOf,
	namesOf,
	sheetOf,
	summariesOf,
	summaryOf,
	withSaved,
	type ScoreSheet
} from '#lib/scoring/score-sheet.ts';
import type { SchemeComponent } from '#lib/server/grading-schemes.ts';
import type { SectionScores } from '#lib/server/section-scores.ts';

const [ADA, BIMA, CITRA, LEFT] = ['ada', 'bima', 'citra', 'left'] as const;
const GROUP = { id: 'alfa', assessmentId: 'esai', name: 'Alfa', studentIds: [ADA, BIMA, LEFT] };

function component(id: string, weight: number, assessmentIds: string[]): SchemeComponent {
	const assessments = assessmentIds.map((assessmentId) => ({
		id: assessmentId,
		name: `Penilaian ${assessmentId}`,
		hasRubric: false,
		publishedAt: null,
		assignmentId: null
	}));
	return { id, name: `Komponen ${id}`, weight, assessments };
}

const SCHEME = {
	revision: 1,
	components: [
		component('tugas', 2500, ['esai', 'video']),
		component('kuis', 1500, ['kuis-1', 'kuis-2']),
		component('keaktifan', 1000, ['diskusi']),
		component('uts', 2000, ['uts']),
		component('uas', 3000, ['uas'])
	],
	rubricMinimums: [0, 2000, 4100, 6100, 8100],
	letterGrades: [
		{ name: 'A', minimum: 8000 },
		{ name: 'B', minimum: 7000 },
		{ name: 'E', minimum: 0 }
	]
};

const ANSWER: SectionScores = {
	scheme: SCHEME,
	parallelSections: [{ id: 'section', name: '1A' }],
	students: [
		{ id: ADA, studentNumber: '01', name: 'Ada', status: 'active' },
		{ id: BIMA, studentNumber: '02', name: 'Bima', status: 'active' },
		{ id: CITRA, studentNumber: '03', name: 'Citra', status: 'active' },
		{ id: LEFT, studentNumber: '04', name: 'Lama', status: 'removed' }
	],
	groups: [GROUP],
	scores: {
		esai: { [BIMA]: 6000 },
		video: { [ADA]: 8500 },
		'kuis-1': { [ADA]: 7800, [BIMA]: 0 },
		'kuis-2': { [ADA]: 9000 },
		diskusi: { [ADA]: 8800 },
		uts: { [ADA]: 7400 },
		uas: { [ADA]: 7900, [LEFT]: 1000 }
	},
	groupScores: { esai: { alfa: 8200 } }
};

function sheet(change: Partial<SectionScores> = {}): ScoreSheet {
	return sheetOf({ ...ANSWER, ...change })!;
}

describe('cellOf', () => {
	it('gives a member the score of the group', () => {
		expect(cellOf(sheet(), { assessmentId: 'esai', studentId: ADA })).toEqual({
			own: null,
			group: { id: 'alfa', name: 'Alfa', value: 8200 },
			effective: 8200,
			isOverride: false
		});
	});

	it('puts the own score of a member before that of the group', () => {
		expect(cellOf(sheet(), { assessmentId: 'esai', studentId: BIMA })).toMatchObject({
			own: 6000,
			effective: 6000,
			isOverride: true
		});
	});

	it('knows no override outside a group', () => {
		const position = { assessmentId: 'esai', studentId: CITRA };
		const direct = sheet({ scores: { esai: { [CITRA]: 5000 } } });
		expect(cellOf(sheet(), position)).toMatchObject({ group: null, effective: null });
		expect(cellOf(direct, position)).toMatchObject({ effective: 5000, isOverride: false });
	});

	it('keeps 0 apart from an empty score', () => {
		const effective = (studentId: string) =>
			cellOf(sheet(), { assessmentId: 'kuis-1', studentId }).effective;
		expect([effective(BIMA), effective(CITRA)]).toEqual([0, null]);
	});
});

describe('summaryOf', () => {
	it('matches the example of the specification', () => {
		expect(summaryOf(sheet(), ADA)).toEqual({
			componentScores: [8350, 8400, 8800, 7400, 7900],
			finalScore: 8078,
			collected: { points: 8078, weight: 10_000 },
			letterGrade: 'A'
		});
	});

	it('has no final score or letter while one score is empty', () => {
		const scores = { ...ANSWER.scores, uas: {} };
		expect(summaryOf(sheet({ scores }), ADA)).toMatchObject({
			finalScore: null,
			collected: { points: 5708, weight: 7000 },
			letterGrade: null
		});
	});

	it('computes with other rules than the stored ones', () => {
		const rules = {
			components: [{ weight: 10_000, assessments: [{ id: 'uas' }] }],
			letterGrades: [{ name: 'Lulus', minimum: 0 }]
		};
		expect(summaryOf(sheet(), ADA, rules)).toMatchObject({
			finalScore: 7900,
			letterGrade: 'Lulus'
		});
	});

	it('is the same in the summary of the whole class', () => {
		const summaries = summariesOf(sheet());
		expect([...summaries.keys()]).toEqual([ADA, BIMA, CITRA, LEFT]);
		expect(summaries.get(ADA)).toEqual(summaryOf(sheet(), ADA));
	});
});

describe('the class', () => {
	it('counts the empty scores of active students only', () => {
		const counts = ['esai', 'kuis-1', 'uas'].map((id) => emptyCountOf(sheet(), id));
		expect(counts).toEqual([1, 1, 2]);
	});

	it('leaves removed students out of the class', () => {
		expect(classValuesOf(sheet(), 'uas')).toEqual([7900, null, null]);
		expect(classValuesOf(sheet(), 'esai')).toEqual([8200, 6000, null]);
	});

	it.each([
		{ values: [8200, 6000, null], average: 7100 },
		{ values: [0, 100], average: 50 },
		{ values: [8000, 8001], average: 8001 },
		{ values: [null, null], average: null },
		{ values: [], average: null }
	])('averages $values without the empty ones to $average', ({ values, average }) => {
		expect(averageOf(values)).toBe(average);
	});
});

describe('withSaved', () => {
	const member = { kind: 'student', assessmentId: 'esai', groupId: 'alfa' } as const;
	const effective = (changed: ScoreSheet) =>
		[ADA, BIMA, LEFT].map(
			(id) => cellOf(changed, { assessmentId: 'esai', studentId: id }).effective
		);

	it('brings a group score to every member without an override', () => {
		const target = { kind: 'group', assessmentId: 'esai', groupId: 'alfa' } as const;
		const before = sheet();
		expect(effective(withSaved(before, { target, value: 9000, effective: 9000 }))).toEqual([
			9000, 6000, 9000
		]);
		expect(effective(withSaved(before, { target, value: null, effective: null }))).toEqual([
			null,
			6000,
			null
		]);
		expect(effective(before)).toEqual([8200, 6000, 8200]);
	});

	it('changes one member only for a score of their own', () => {
		const target = { ...member, studentId: ADA };
		expect(effective(withSaved(sheet(), { target, value: 0, effective: 0 }))).toEqual([
			0, 6000, 8200
		]);
	});

	it('takes the group score the server answered after an override is removed', () => {
		const target = { ...member, studentId: BIMA };
		expect(effective(withSaved(sheet(), { target, value: null, effective: 8400 }))).toEqual([
			8400, 8400, 8400
		]);
	});

	it('writes the first score of an assessment', () => {
		const target = {
			kind: 'student',
			assessmentId: 'baru',
			studentId: CITRA,
			groupId: null
		} as const;
		const next = withSaved(sheet(), { target, value: 7000, effective: 7000 });
		expect(cellOf(next, { assessmentId: 'baru', studentId: CITRA }).effective).toBe(7000);
	});
});

describe('names and columns', () => {
	it('lists the assessments in the order of the scheme', () => {
		const columns = columnsOf(sheet());
		expect(columns.map(({ id }) => id).join()).toBe('esai,video,kuis-1,kuis-2,diskusi,uts,uas');
		expect(columns[2]?.componentId).toBe('kuis');
	});

	it('names the student or the group of a score', () => {
		const target = { kind: 'group', assessmentId: 'esai', groupId: 'alfa' } as const;
		const student = { ...target, kind: 'student', studentId: ADA } as const;
		expect(namesOf(sheet(), target)).toEqual({ owner: 'Alfa', assessment: 'Penilaian esai' });
		expect(namesOf(sheet(), student)?.owner).toBe('Ada');
		expect(namesOf(sheet(), { ...target, groupId: 'hilang' })).toBeNull();
		expect(namesOf(sheet(), { ...target, assessmentId: 'hilang' })).toBeNull();
	});

	it('has no sheet without a saved scheme', () => {
		expect(sheetOf({ ...ANSWER, scheme: null })).toBeNull();
	});
});
