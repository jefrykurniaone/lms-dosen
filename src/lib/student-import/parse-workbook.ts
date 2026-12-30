import { InvalidInputError, readSheet, type Cell } from 'read-excel-file/universal-single-thread';
import type { m as messages } from '#lib/paraglide/messages.js';
import {
	cleanStudentNumber,
	cleanText,
	FILE_LIMITS,
	type ImportRow
} from '#lib/student-import/classify-rows.ts';

type WorkbookProblem =
	'too_large' | 'not_excel' | 'old_excel' | 'missing_columns' | 'no_rows' | 'too_many_rows';

type Messages = typeof messages;

type Columns = { headerIndex: number; number: number; name: number };

const BYTES_PER_MEGABYTE = 1024 * 1024;
const HEADER_SEARCH_ROWS = 20;
const FIRST_INEXACT_INTEGER = 1e15;
const NUMBER_HEADINGS = new Set([
	'nim',
	'npm',
	'nomor induk mahasiswa',
	'no induk mahasiswa',
	'student number',
	'student id'
]);
const NAME_HEADINGS = new Set([
	'nama',
	'nama mahasiswa',
	'nama lengkap',
	'name',
	'student name',
	'full name'
]);
const PROBLEM_TEXTS: Record<WorkbookProblem, (m: Messages) => string> = {
	not_excel: (m) => m.import_not_excel(),
	old_excel: (m) => m.import_old_excel(),
	too_large: (m) => m.import_too_large(FILE_LIMITS),
	missing_columns: (m) => m.import_missing_columns(),
	no_rows: (m) => m.import_no_rows(),
	too_many_rows: (m) => m.import_too_many_rows(FILE_LIMITS)
};
const FORMAT_LITERALS = /"[^"]*(?:"|$)|\\.|_.|\*.|\[[^\]]*(?:\]|$)/g;

export class WorkbookError extends Error {
	readonly problem: WorkbookProblem;

	constructor(problem: WorkbookProblem, cause?: unknown) {
		super(`The workbook cannot be imported: ${problem}`, { cause });
		this.name = 'WorkbookError';
		this.problem = problem;
	}
}

export function explainProblem({ problem }: WorkbookError, m: Messages): string {
	return PROBLEM_TEXTS[problem](m);
}

async function readCells(file: Blob): Promise<Cell[][]> {
	try {
		return await readSheet(file, { detailed: true });
	} catch (cause) {
		const isOldExcel =
			cause instanceof InvalidInputError && cause.code === 'XLS_FILE_NOT_SUPPORTED';
		throw new WorkbookError(isOldExcel ? 'old_excel' : 'not_excel', cause);
	}
}

function textOf(cell: Cell | undefined): string {
	const value = cell?.value ?? '';
	return cleanText(value instanceof Date ? value.toISOString() : String(value));
}

function headingOf(cell: Cell): string {
	return cleanText(textOf(cell).replace(/[.:]/g, '')).toLowerCase();
}

function findColumns(rows: Cell[][]): Columns {
	for (const [headerIndex, row] of rows.slice(0, HEADER_SEARCH_ROWS).entries()) {
		const headings = row.map(headingOf);
		const number = headings.findIndex((heading) => NUMBER_HEADINGS.has(heading));
		const name = headings.findIndex((heading) => NAME_HEADINGS.has(heading));
		if (number >= 0 && name >= 0) return { headerIndex, number, name };
	}
	throw new WorkbookError('missing_columns');
}

function paddedLength(format = ''): number {
	const [positiveFormat = ''] = format.replace(FORMAT_LITERALS, '').split(';');
	const [integerFormat = ''] = positiveFormat.split(/[.E]/i);
	return integerFormat.replace(/[^0]/g, '').length;
}

function readNumber(cell: Cell | undefined): Pick<ImportRow, 'studentNumber' | 'isNumberExact'> {
	const value = cell?.value;
	if (typeof value === 'number') {
		const isPlain = Number.isInteger(value) && value >= 0 && value < FIRST_INEXACT_INTEGER;
		const digits = String(value);
		const studentNumber = isPlain ? digits.padStart(paddedLength(cell?.format), '0') : digits;
		return { studentNumber, isNumberExact: isPlain };
	}
	const isText = value === null || value === undefined || typeof value === 'string';
	return { studentNumber: cleanStudentNumber(textOf(cell)), isNumberExact: isText };
}

export async function parseWorkbook(file: Blob): Promise<ImportRow[]> {
	if (file.size > FILE_LIMITS.megabytes * BYTES_PER_MEGABYTE) throw new WorkbookError('too_large');
	const cells = await readCells(file);
	const { headerIndex, number, name } = findColumns(cells);
	const rows = cells
		.map((row, index) => ({
			rowNumber: index + 1,
			name: textOf(row[name]),
			...readNumber(row[number])
		}))
		.slice(headerIndex + 1)
		.filter((row) => row.studentNumber !== '' || row.name !== '');
	if (rows.length === 0) throw new WorkbookError('no_rows');
	if (rows.length > FILE_LIMITS.rows) throw new WorkbookError('too_many_rows');
	return rows;
}
