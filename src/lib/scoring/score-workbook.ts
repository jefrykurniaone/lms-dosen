import writeExcelFile, {
	type CellObject,
	type Row
} from 'write-excel-file/universal-single-thread';
import {
	activeStudentsOf,
	cellOf,
	columnsOf,
	summaryOf,
	type ScoreSheet
} from '#lib/scoring/score-sheet.ts';
import type { ScoredStudent } from '#lib/server/section-scores.ts';

export type WorkbookTexts = {
	sheetName: string;
	studentNumber: string;
	studentName: string;
	componentScore: (component: { name: string; weight: number }) => string;
	finalScore: string;
	letterGrade: string;
};

const HUNDREDTHS_PER_UNIT = 100;
const TEXT_FORMAT = '@';
const STUDENT_NUMBER_COLUMN = { width: 20 };
const NAME_COLUMN = { width: 40 };
const SCORE_COLUMN = { width: 20 };

function textCell(value: string): CellObject {
	return { value, type: String, format: TEXT_FORMAT };
}

function scoreCell(hundredths: number | null): CellObject | null {
	return hundredths === null ? null : { value: hundredths / HUNDREDTHS_PER_UNIT, type: Number };
}

function headingRow(sheet: ScoreSheet, texts: WorkbookTexts): Row {
	return [
		texts.studentNumber,
		texts.studentName,
		...columnsOf(sheet).map(({ name }) => name),
		...sheet.scheme.components.map(texts.componentScore),
		texts.finalScore,
		texts.letterGrade
	].map(textCell);
}

function studentRow(sheet: ScoreSheet, { id, studentNumber, name }: ScoredStudent): Row {
	const scores = columnsOf(sheet).map(
		({ id: assessmentId }) => cellOf(sheet, { assessmentId, studentId: id }).effective
	);
	const { componentScores, finalScore, letterGrade } = summaryOf(sheet, id);
	return [
		textCell(studentNumber),
		textCell(name),
		...[...scores, ...componentScores, finalScore].map(scoreCell),
		letterGrade === null ? null : textCell(letterGrade)
	];
}

export function buildScoreWorkbook(sheet: ScoreSheet, texts: WorkbookTexts): Promise<Blob> {
	const headings = headingRow(sheet, texts);
	const rows = activeStudentsOf(sheet).map((student) => studentRow(sheet, student));
	const columns = [
		STUDENT_NUMBER_COLUMN,
		NAME_COLUMN,
		...headings.slice(2).map(() => SCORE_COLUMN)
	];
	return writeExcelFile([headings, ...rows], { columns, sheet: texts.sheetName }).toBlob();
}
