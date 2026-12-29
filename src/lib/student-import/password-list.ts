import writeExcelFile, { type CellObject } from 'write-excel-file/universal-single-thread';
import type { m as messages } from '#lib/paraglide/messages.js';

export type PasswordListRow = { studentNumber: string; name: string; password: string };

const ADDRESS_LIFETIME_MS = 60_000;
const NOT_IN_FILE_NAME = /[^\p{L}\p{N}]+/gu;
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
	const address = URL.createObjectURL(await buildPasswordList(headings, rows));
	const link = document.createElement('a');
	link.href = address;
	link.download = m.import_file_name({ name: sectionLabel.replace(NOT_IN_FILE_NAME, '-') });
	link.click();
	setTimeout(() => URL.revokeObjectURL(address), ADDRESS_LIFETIME_MS);
}
