import { cleanText } from '#lib/student-import/classify-rows.ts';

export type LecturerTitles = { titlePrefix: string | null; titleSuffix: string | null };
export type TitledName = LecturerTitles & { name: string };

export const MAXIMUM_LECTURER_TITLE_LENGTH = 50;

const LEADING_COMMAS = /^[\s,]+/;

export function tidyTitles(prefix: string, suffix: string): LecturerTitles {
	return {
		titlePrefix: cleanText(prefix) || null,
		titleSuffix: cleanText(suffix).replace(LEADING_COMMAS, '') || null
	};
}

export function isTitleTooLong(title: string | null): boolean {
	return title !== null && title.length > MAXIMUM_LECTURER_TITLE_LENGTH;
}

export function displayName({ name, titlePrefix, titleSuffix }: TitledName): string {
	const prefixed = titlePrefix ? `${titlePrefix} ${name}` : name;
	return titleSuffix ? `${prefixed}, ${titleSuffix}` : prefixed;
}
