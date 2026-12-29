import type { StudentPreview } from '#lib/server/enrollments.ts';
import type { StudentToEnroll } from '#lib/student-import/send-batches.ts';
import { isValidUsername, normalizeUsername } from '#lib/username.ts';

export type ImportRow = {
	rowNumber: number;
	studentNumber: string;
	name: string;
	isNumberExact: boolean;
};

export type RowProblem =
	| 'number_missing'
	| 'number_invalid'
	| 'number_duplicate'
	| 'number_unavailable'
	| 'name_missing'
	| 'name_too_long';

export type ClassifiedRow = ImportRow & {
	status: 'new' | 'has_account' | 'enrolled' | 'problem';
	problem: RowProblem | null;
	accountName: string | null;
};

export const MAXIMUM_STUDENT_NAME_LENGTH = 100;
export const FILE_LIMITS = { rows: 500, megabytes: 2 };

const INVISIBLE = /\p{Cf}/gu;
const SPACING = /[\s\p{Cc}]+/gu;

export function cleanText(text: string): string {
	return text.normalize('NFC').replace(INVISIBLE, '').replace(SPACING, ' ').trim();
}

export function cleanStudentNumber(text: string): string {
	return normalizeUsername(cleanText(text));
}

export function rowProblem({ studentNumber, name, isNumberExact }: ImportRow): RowProblem | null {
	if (studentNumber === '') return 'number_missing';
	if (!isNumberExact || !isValidUsername(studentNumber)) return 'number_invalid';
	if (name === '') return 'name_missing';
	return name.length > MAXIMUM_STUDENT_NAME_LENGTH ? 'name_too_long' : null;
}

function repeatedNumbers(rows: ImportRow[]): Set<string> {
	const seen = new Set<string>();
	const repeated = new Set<string>();
	for (const { studentNumber } of rows) {
		if (seen.has(studentNumber)) repeated.add(studentNumber);
		seen.add(studentNumber);
	}
	return repeated;
}

function problemsOf(rows: ImportRow[]): (RowProblem | null)[] {
	const repeated = repeatedNumbers(rows);
	return rows.map(
		(row) => rowProblem(row) ?? (repeated.has(row.studentNumber) ? 'number_duplicate' : null)
	);
}

function classifyRow(
	row: ImportRow,
	fileProblem: RowProblem | null,
	preview: StudentPreview | undefined
): ClassifiedRow {
	if (fileProblem || !preview || preview.status === 'unavailable') {
		const problem = fileProblem ?? 'number_unavailable';
		return { ...row, status: 'problem', problem, accountName: null };
	}
	const isSameName = preview.accountName === null || preview.accountName === row.name;
	const accountName = isSameName ? null : preview.accountName;
	return { ...row, status: preview.status, problem: null, accountName };
}

export function numbersToPreview(rows: ImportRow[]): string[] {
	const problems = problemsOf(rows);
	return rows.filter((_, index) => !problems[index]).map(({ studentNumber }) => studentNumber);
}

export function classifyRows(rows: ImportRow[], previews: StudentPreview[]): ClassifiedRow[] {
	const problems = problemsOf(rows);
	const previewByNumber = new Map(previews.map((preview) => [preview.studentNumber, preview]));
	return rows.map((row, index) =>
		classifyRow(row, problems[index] ?? null, previewByNumber.get(row.studentNumber))
	);
}

export function studentsToEnroll(rows: ClassifiedRow[]): StudentToEnroll[] {
	return rows
		.filter(({ status }) => status === 'new' || status === 'has_account')
		.map(({ studentNumber, name, status }) => ({
			studentNumber,
			name,
			hasAccount: status === 'has_account'
		}));
}
