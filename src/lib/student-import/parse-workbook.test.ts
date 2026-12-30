import { describe, expect, it } from 'vitest';
import writeExcelFile, { type Row } from 'write-excel-file/universal-single-thread';
import { FILE_LIMITS } from '#lib/student-import/classify-rows.ts';
import { parseWorkbook } from '#lib/student-import/parse-workbook.ts';
import { buildPasswordList } from '#lib/student-import/password-list.ts';

const HEADINGS: Row = ['NIM', 'Nama'];
const NAME = 'Mahasiswa Contoh 1';
const OLD_EXCEL_START = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function workbook(...rows: Row[]): Promise<Blob> {
	return writeExcelFile(rows).toBlob();
}

function numberCell(value: number, format?: string) {
	return { value, type: Number, format };
}

async function numberFrom(cell: Row[number]) {
	const [row] = await parseWorkbook(await workbook(HEADINGS, [cell, NAME]));
	return [row?.studentNumber, row?.isNumberExact];
}

describe('a student number', () => {
	it.each([
		['text', '00012345', '00012345'],
		['text typed as such', { value: '00012345', type: String, format: '@' }, '00012345'],
		['a zero-padded number', numberCell(12345, '00000000'), '00012345'],
		['padding with literals', numberCell(12345, '[$-421]"No "0000\\-0000;-0'), '00012345'],
		['padding inside an unclosed quote', numberCell(12345, '0"00000000'), '12345'],
		['padding inside an unclosed bracket', numberCell(12345, '0[00000000'), '12345'],
		['padding shorter than the number', numberCell(12345, '000'), '12345'],
		['a number that already lost its zeros', numberCell(12345), '12345'],
		['a number with separators', numberCell(12345, '#,##0.00'), '12345'],
		['the longest exact number', numberCell(999_999_999_999_999), '999999999999999']
	])('is read from %s', async (_, cell, studentNumber) => {
		expect(await numberFrom(cell)).toEqual([studentNumber, true]);
	});

	it.each([
		['a number that Excel has rounded', numberCell(1_234_567_890_123_456)],
		['a fraction', numberCell(12345.5)],
		['a negative number', numberCell(-12345)],
		['a date', { value: new Date(0), type: Date, format: 'dd/mm/yyyy' }],
		['a yes or no', { value: true, type: Boolean }]
	])('is not trusted when it comes from %s', async (_, cell) => {
		expect((await numberFrom(cell))[1]).toBe(false);
	});
});

describe('parseWorkbook', () => {
	it('finds the columns under a title, in any order, and keeps the row numbers', async () => {
		const file = await workbook(
			['Daftar mahasiswa'],
			[null],
			['No.', 'NAMA  Mahasiswa:', 'Catatan', 'N.I.M.'],
			[1, NAME, 'x', '00012345'],
			[null, null, 'y', null],
			[2, null, null, '00012346'],
			[3, 'Tanpa Nomor', null, null]
		);

		expect(await parseWorkbook(file)).toEqual([
			{ rowNumber: 4, studentNumber: '00012345', name: NAME, isNumberExact: true },
			{ rowNumber: 6, studentNumber: '00012346', name: '', isNumberExact: true },
			{ rowNumber: 7, studentNumber: '', name: 'Tanpa Nomor', isNumberExact: true }
		]);
	});

	it.each([
		['text', new Blob(['NIM,Nama']), 'not_excel'],
		['an empty file', new Blob([]), 'not_excel'],
		['a broken archive', new Blob(['PK\u0003\u0004 broken']), 'not_excel'],
		['an old workbook', new Blob([new Uint8Array(OLD_EXCEL_START)]), 'old_excel'],
		['a huge file', new Blob([new Uint8Array(2 * 1024 * 1024 + 1)]), 'too_large']
	])('refuses %s', async (_, file, problem) => {
		await expect(parseWorkbook(file)).rejects.toMatchObject({ name: 'WorkbookError', problem });
	});

	it.each([
		['no name column', [['NIM', 'Alamat']], 'missing_columns'],
		['no number column', [['Nama', 'Alamat']], 'missing_columns'],
		['nothing under the headings', [HEADINGS, [null, ' ']], 'no_rows'],
		[
			'too many students',
			[HEADINGS, ...Array.from({ length: FILE_LIMITS.rows + 1 }, (_, index) => [index, NAME])],
			'too_many_rows'
		]
	] as [string, Row[], string][])('refuses a workbook with %s', async (_, rows, problem) => {
		await expect(parseWorkbook(await workbook(...rows))).rejects.toMatchObject({ problem });
	});
});

describe('buildPasswordList', () => {
	it('writes every value as text, formula characters included', async () => {
		const headings = { studentNumber: 'NIM', name: 'Nama', password: 'Password' };
		const names = ['=SUM(A1:A9)', '+62', '-1', '@nama', NAME];
		const list = await buildPasswordList(
			headings,
			names.map((name, index) => ({ studentNumber: `0001234${index}`, name, password: '=abc' }))
		);

		expect(await parseWorkbook(list)).toEqual(
			names.map((name, index) => ({
				rowNumber: index + 2,
				studentNumber: `0001234${index}`,
				name,
				isNumberExact: true
			}))
		);
		const { readSheet } = await import('read-excel-file/universal-single-thread');
		const cells = (await readSheet(list, { detailed: true })).flat();
		expect(cells.every(({ value, formula }) => typeof value === 'string' && !formula)).toBe(true);
	});
});
