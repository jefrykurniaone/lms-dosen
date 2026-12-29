import { describe, expect, it } from 'vitest';
import type { StudentPreview } from '#lib/server/enrollments.ts';
import {
	classifyRows,
	cleanStudentNumber,
	cleanText,
	numbersToPreview,
	studentsToEnroll,
	type ImportRow
} from '#lib/student-import/classify-rows.ts';

const LONGEST_NAME = 'x'.repeat(100);

function row(studentNumber: string, name = 'Mahasiswa Contoh', change: Partial<ImportRow> = {}) {
	return { rowNumber: 2, studentNumber, name, isNumberExact: true, ...change };
}

function preview(
	studentNumber: string,
	status: StudentPreview['status'],
	accountName: string | null = null
): StudentPreview {
	return { studentNumber, status, accountName };
}

describe('classifyRows', () => {
	it.each([
		[row(''), 'number_missing'],
		[row('', ''), 'number_missing'],
		[row('12'), 'number_invalid'],
		[row('123 456'), 'number_invalid'],
		[row('12.5', 'Mahasiswa Contoh', { isNumberExact: false }), 'number_invalid'],
		[row('00012345', ''), 'name_missing'],
		[row('00012345', `${LONGEST_NAME}x`), 'name_too_long']
	])('marks %j as a problem', (broken, problem) => {
		const previews = [preview(broken.studentNumber, 'new')];

		expect(numbersToPreview([broken])).toEqual([]);
		expect(classifyRows([broken], previews)).toEqual([
			{ ...broken, status: 'problem', problem, accountName: null }
		]);
	});

	it('marks every row of a repeated number, because either name can be the wrong one', () => {
		const rows = [row('00012345', 'A'), row('00012346'), row('00012345', 'B')];
		const classified = classifyRows(rows, [preview('00012346', 'new')]);

		expect(numbersToPreview(rows)).toEqual(['00012346']);
		expect(classified.map(({ problem }) => problem)).toEqual([
			'number_duplicate',
			null,
			'number_duplicate'
		]);
	});

	it('takes the state from the preview, whatever its order', () => {
		const rows = [row('00012345', LONGEST_NAME), row('00012346'), row('00012347'), row('dosen')];
		const previews = [
			preview('dosen', 'unavailable'),
			preview('00012347', 'enrolled', 'Mahasiswa Contoh'),
			preview('00012346', 'has_account', 'Mahasiswa Contoh'),
			preview('00012345', 'new')
		];

		expect(classifyRows(rows, previews).map(({ status, problem }) => [status, problem])).toEqual([
			['new', null],
			['has_account', null],
			['enrolled', null],
			['problem', 'number_unavailable']
		]);
	});

	it('keeps the name of the file and names the account only when it differs', () => {
		const rows = [row('00012345', 'Nama Baru'), row('00012346', 'Nama Sama')];
		const previews = [
			preview('00012345', 'has_account', 'Nama Lama'),
			preview('00012346', 'enrolled', 'Nama Sama')
		];

		expect(
			classifyRows(rows, previews).map(({ name, accountName }) => [name, accountName])
		).toEqual([
			['Nama Baru', 'Nama Lama'],
			['Nama Sama', null]
		]);
	});
});

describe('studentsToEnroll', () => {
	it('leaves out problems and students who are already enrolled', () => {
		const rows = [row('00012345'), row('00012346'), row('00012347'), row('')];
		const previews = [
			preview('00012345', 'new'),
			preview('00012346', 'has_account', 'Nama Lama'),
			preview('00012347', 'enrolled', 'Nama Lama')
		];

		expect(studentsToEnroll(classifyRows(rows, previews))).toEqual([
			{ studentNumber: '00012345', name: 'Mahasiswa Contoh', hasAccount: false },
			{ studentNumber: '00012346', name: 'Mahasiswa Contoh', hasAccount: true }
		]);
	});
});

describe('the text of a cell', () => {
	it('loses invisible characters and extra spaces, and nothing else', () => {
		const invisible = String.fromCodePoint(0x200b, 0xfeff);
		const noBreakSpace = String.fromCodePoint(0xa0);

		expect(cleanText(` =SUM(A1)\n${noBreakSpace} -1${invisible} `)).toBe('=SUM(A1) -1');
		expect(cleanStudentNumber(`${invisible}00012345${noBreakSpace}`)).toBe('00012345');
		expect(cleanStudentNumber(' A.0012 ')).toBe('a.0012');
	});
});
