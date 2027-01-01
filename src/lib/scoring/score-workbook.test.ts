import { readSheet } from 'read-excel-file/universal-single-thread';
import { describe, expect, it } from 'vitest';
import { summarize } from '#lib/scoring/final-score.ts';
import { sheetOf, type ScoreSheet } from '#lib/scoring/score-sheet.ts';
import { buildScoreWorkbook, type WorkbookTexts } from '#lib/scoring/score-workbook.ts';
import type { EnrollmentStatus } from '#lib/server/db/schema.ts';

const TEXTS: WorkbookTexts = {
	sheetName: 'Nilai',
	studentNumber: 'NIM',
	studentName: 'Nama',
	componentScore: ({ name, weight }) => `Nilai ${name}, bobot ${weight / 100}%`,
	finalScore: 'Nilai akhir',
	letterGrade: 'Huruf mutu'
};

const ASSESSMENTS = [
	{ component: 'tugas', id: 'esai', name: 'Esai' },
	{ component: 'tugas', id: 'video', name: '=2+2' },
	{ component: 'kuis', id: 'kuis1', name: 'Kuis 1' },
	{ component: 'kuis', id: 'kuis2', name: 'Kuis 2' },
	{ component: 'aktif', id: 'diskusi', name: 'Diskusi' },
	{ component: 'uts', id: 'uts', name: 'UTS' },
	{ component: 'uas', id: 'uas', name: 'UAS' }
];

const COMPONENTS = [
	{ id: 'tugas', name: 'Tugas', weight: 2500 },
	{ id: 'kuis', name: 'Kuis', weight: 1500 },
	{ id: 'aktif', name: '@Keaktifan', weight: 1000 },
	{ id: 'uts', name: 'UTS', weight: 2000 },
	{ id: 'uas', name: 'UAS', weight: 3000 }
];

function student(id: string, studentNumber: string, name: string, status: EnrollmentStatus) {
	return { id, studentNumber, name, status };
}

const STUDENTS = [
	student('lengkap', '00012345', '=1+1', 'active'),
	student('tanpaUas', '00012346', '+62', 'active'),
	student('kosong', '00012347', '-Contoh', 'active'),
	student('keluar', '00012348', 'Mahasiswa Keluar', 'removed')
];

function scoresOf(lengkap: number, tanpaUas?: number): Record<string, number> {
	return tanpaUas === undefined ? { lengkap } : { lengkap, tanpaUas };
}

function sample(): ScoreSheet {
	const components = COMPONENTS.map((component) => ({
		...component,
		assessments: ASSESSMENTS.filter((other) => other.component === component.id).map(
			({ id, name }) => ({ id, name, hasRubric: false, publishedAt: null, assignmentId: null })
		)
	}));
	return sheetOf({
		scheme: {
			revision: 1,
			components,
			rubricMinimums: [0, 2000, 4100, 6100, 8100],
			letterGrades: [
				{ name: '-A', minimum: 8000 },
				{ name: 'E', minimum: 0 }
			]
		},
		parallelSections: [],
		students: STUDENTS,
		groups: [
			{ id: 'g1', assessmentId: 'esai', name: 'Kelompok 1', studentIds: ['lengkap', 'tanpaUas'] }
		],
		scores: {
			esai: { tanpaUas: 8200 },
			video: scoresOf(8500, 8500),
			kuis1: scoresOf(7800, 7800),
			kuis2: scoresOf(9000, 9000),
			diskusi: scoresOf(8800, 8800),
			uts: { ...scoresOf(7400, 7400), keluar: 10_000 },
			uas: scoresOf(7900)
		},
		groupScores: { esai: { g1: 8200 } }
	})!;
}

async function exported() {
	return readSheet(await buildScoreWorkbook(sample(), TEXTS), { trim: false });
}

describe('buildScoreWorkbook', () => {
	it('lists the columns in the order of the table, with the weight of each component', async () => {
		const [headings] = await exported();

		expect(headings).toEqual([
			'NIM',
			'Nama',
			...ASSESSMENTS.map(({ name }) => name),
			'Nilai Tugas, bobot 25%',
			'Nilai Kuis, bobot 15%',
			'Nilai @Keaktifan, bobot 10%',
			'Nilai UTS, bobot 20%',
			'Nilai UAS, bobot 30%',
			'Nilai akhir',
			'Huruf mutu'
		]);
	});

	it('keeps numbers as numbers, empty values empty and removed students out', async () => {
		const [, ...rows] = await exported();

		expect(rows).toEqual([
			[...['00012345', '=1+1', 82, 85, 78, 90, 88, 74, 79], ...[83.5, 84, 88, 74, 79, 80.78, '-A']],
			[
				...['00012346', '+62', 82, 85, 78, 90, 88, 74, null],
				...[83.5, 84, 88, 74, null, null, null]
			],
			['00012347', '-Contoh', ...Array.from({ length: 14 }, () => null)]
		]);
	});

	it('writes the final score that summarize gives for each student', async () => {
		const expected = summarize([
			{ weight: 2500, values: [8200, 8500] },
			{ weight: 1500, values: [7800, 9000] },
			{ weight: 1000, values: [8800] },
			{ weight: 2000, values: [7400] },
			{ weight: 3000, values: [7900] }
		]).finalScore!;
		const [headings, first] = await exported();

		expect(first?.[headings!.indexOf('Nilai akhir')]).toBe(expected / 100);
	});

	it('writes no formula, whatever a text starts with', async () => {
		const file = await buildScoreWorkbook(sample(), TEXTS);
		const cells = (await readSheet(file, { detailed: true })).flat();

		expect(cells.filter(({ formula }) => formula)).toEqual([]);
	});
});
