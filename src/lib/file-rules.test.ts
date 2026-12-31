import { describe, expect, it } from 'vitest';
import {
	BACKUP_RESERVE_BYTES,
	fileFormatOf,
	fileNameProblem,
	MAXIMUM_FILE_BYTES,
	MAXIMUM_FILE_NAME_LENGTH,
	STORAGE_LIMIT_BYTES,
	STORAGE_WARNING_BYTES
} from '#lib/file-rules.ts';

const EXTENSION = '.pdf';

describe('the limits', () => {
	it('count MB and GB in decimals', () => {
		expect(MAXIMUM_FILE_BYTES).toEqual({ lecturer: 25_000_000, student: 10_000_000 });
		expect(STORAGE_WARNING_BYTES).toBe(7_000_000_000);
		expect(STORAGE_LIMIT_BYTES).toBe(9_000_000_000);
		expect(BACKUP_RESERVE_BYTES).toBe(500_000_000);
	});
});

describe('fileFormatOf', () => {
	it.each([
		['modul.pdf', 'pdf'],
		['Slide 1.PPT', 'ppt'],
		['slide.v2.pptx', 'pptx'],
		['Tugas ā.Doc', 'doc'],
		['laporan.docx', 'docx'],
		['modul.pdf.exe', null],
		['modul', null],
		['pdf', null],
		['.pdf', null],
		[' .pdf', null],
		['modul.', null]
	])('reads the format of %j as %s', (name, format) => {
		expect(fileFormatOf(name)).toBe(format);
	});
});

describe('fileNameProblem', () => {
	it.each([
		['modul 1 – revisi.pdf', null],
		['', 'required'],
		['   ', 'required'],
		['modul', 'unsupported_format'],
		['modul.zip', 'unsupported_format'],
		['a/b.pdf', 'invalid'],
		['a\\b.pdf', 'invalid'],
		['a\nb.pdf', 'invalid'],
		['a\u0000b.pdf', 'invalid'],
		['x'.repeat(MAXIMUM_FILE_NAME_LENGTH - EXTENSION.length) + EXTENSION, null],
		['x'.repeat(MAXIMUM_FILE_NAME_LENGTH) + EXTENSION, 'too_long']
	])('answers for %j with %s', (name, problem) => {
		expect(fileNameProblem(name)).toBe(problem);
	});
});
