export const FILE_FORMATS = ['pdf', 'ppt', 'pptx', 'doc', 'docx'] as const;
export type FileFormat = (typeof FILE_FORMATS)[number];

export type FileNameProblem = 'required' | 'too_long' | 'invalid' | 'unsupported_format';

export const BYTES_PER_MB = 1_000_000;
export const BYTES_PER_GB = 1_000_000_000;

export const MAXIMUM_FILE_BYTES = {
	lecturer: 25 * BYTES_PER_MB,
	student: 10 * BYTES_PER_MB
} as const;
export const MAXIMUM_FILE_NAME_LENGTH = 200;
export const ATTACHMENTS_PER_ASSIGNMENT = 3;
export const ITEMS_PER_SUBMISSION = 3;
export const STUDENT_UPLOADS_PER_DAY = 30;

export const STORAGE_LIMIT_BYTES = 9 * BYTES_PER_GB;
export const STORAGE_WARNING_BYTES = 7 * BYTES_PER_GB;
export const BACKUP_RESERVE_BYTES = 0.5 * BYTES_PER_GB;

export const CONTENT_TYPES: Record<FileFormat, string> = {
	pdf: 'application/pdf',
	ppt: 'application/vnd.ms-powerpoint',
	pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	doc: 'application/msword',
	docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
};

const FORBIDDEN_IN_NAME = /[\p{Cc}\p{Cs}/\\]/u;

export function fileFormatOf(name: string): FileFormat | null {
	const dot = name.lastIndexOf('.');
	if (dot < 0 || name.slice(0, dot).trim() === '') return null;
	const extension = name.slice(dot + 1).toLowerCase();
	return FILE_FORMATS.find((format) => format === extension) ?? null;
}

export function fileNameProblem(name: string): FileNameProblem | null {
	if (name.trim() === '') return 'required';
	if (name.length > MAXIMUM_FILE_NAME_LENGTH) return 'too_long';
	if (FORBIDDEN_IN_NAME.test(name)) return 'invalid';
	return fileFormatOf(name) ? null : 'unsupported_format';
}
