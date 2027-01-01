import writeExcelFile, { type CellObject } from 'write-excel-file/universal-single-thread';
import type { m as messages } from '#lib/paraglide/messages.js';
import { fileNamePart, saveFile } from '#lib/save-file.ts';

export type PasswordListRow = { studentNumber: string; name: string; password: string };

const TEXT_FORMAT = '@';
const COLUMN_WIDTHS = [{ width: 20 }, { width: 40 }, { width: 20 }];

function textCell(value: string): CellObject {
	return { value, type: String, format: TEXT_FORMAT };
}

export function buildPasswordList(
	headings: PasswordListRow,
	rows: PasswordListRow[]
): Promise<Blob> {
	const cells = [headings, ...rows].map(({ studentNumber, name, password }) =>
		[studentNumber, name, password].map(textCell)
	);
	return writeExcelFile(cells, { columns: COLUMN_WIDTHS }).toBlob();
}

export async function savePasswordList(
	sectionLabel: string,
	rows: PasswordListRow[],
	m: typeof messages
): Promise<void> {
	const headings = {
		studentNumber: m.student_number(),
		name: m.student_name(),
		password: m.student_password()
	};
	const fileName = m.import_file_name({ name: fileNamePart(sectionLabel) });
	saveFile(await buildPasswordList(headings, rows), fileName);
}
