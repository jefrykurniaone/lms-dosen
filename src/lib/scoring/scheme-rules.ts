export type SchemeProblemCode =
	| 'required'
	| 'too_long'
	| 'duplicate'
	| 'invalid'
	| 'out_of_range'
	| 'not_full'
	| 'wrong_count'
	| 'not_zero'
	| 'not_ascending'
	| 'not_descending';

export type SchemeProblem = { field: string; code: SchemeProblemCode };

export type SchemeDraft = {
	components: readonly { id: string | null; name: string; weight: number | null }[];
	rubricMinimums: readonly (number | null)[];
	letterGrades: readonly { name: string; minimum: number | null }[];
};

export type ValidScheme = {
	components: { id: string | null; name: string; weight: number }[];
	rubricMinimums: number[];
	letterGrades: { name: string; minimum: number }[];
};

type Code = SchemeProblemCode | null;
type Sent = Record<string, unknown>;

export const FULL_WEIGHT = 10_000;
export const HIGHEST_SCORE = 10_000;
export const RUBRIC_GRADE_COUNT = 5;
export const MAXIMUM_SCHEME_NAME_LENGTH = 100;

const COMPONENTS_FIELD = 'components';
const RUBRIC_FIELD = 'rubricMinimums';
const LETTERS_FIELD = 'letterGrades';
const LOWEST_WEIGHT = 1;
const REQUIRED = 'required';

function nameKeyOf(name: string): string {
	return name
		.normalize('NFKC')
		.replace(/\p{Cf}/gu, '')
		.replace(/[\s\p{Cc}]+/gu, ' ')
		.trim()
		.toLowerCase();
}

function nameCodes(rows: readonly { name: string }[]): Code[] {
	const keys = rows.map(({ name }) => nameKeyOf(name));
	return rows.map(({ name }, index) => {
		const key = nameKeyOf(name);
		if (key === '') return REQUIRED;
		if (name.trim().length > MAXIMUM_SCHEME_NAME_LENGTH) return 'too_long';
		return keys.indexOf(key) < index ? 'duplicate' : null;
	});
}

function idCodes(ids: readonly (string | null)[]): Code[] {
	return ids.map((id, index) => {
		if (id === null) return null;
		if (id === '') return 'invalid';
		return ids.indexOf(id) < index ? 'duplicate' : null;
	});
}

function numberCode(value: number | null, lowest: number, highest: number): Code {
	if (value === null) return REQUIRED;
	if (!Number.isInteger(value)) return 'invalid';
	return value < lowest || value > highest ? 'out_of_range' : null;
}

function problem(field: string, code: Code | undefined): SchemeProblem[] {
	return code ? [{ field, code }] : [];
}

function componentProblems(components: SchemeDraft['components']): SchemeProblem[] {
	const ids = idCodes(components.map(({ id }) => id));
	const names = nameCodes(components);
	const weights = components.map(({ weight }) => numberCode(weight, LOWEST_WEIGHT, FULL_WEIGHT));
	const ofRows = components.flatMap((_, index) => [
		...problem(`${COMPONENTS_FIELD}.${index}.id`, ids[index]),
		...problem(`${COMPONENTS_FIELD}.${index}.name`, names[index]),
		...problem(`${COMPONENTS_FIELD}.${index}.weight`, weights[index])
	]);
	if (components.length === 0) return problem(COMPONENTS_FIELD, REQUIRED);
	if (weights.some((code) => code !== null)) return ofRows;
	const total = components.reduce((sum, { weight }) => sum + (weight ?? 0), 0);
	return [...ofRows, ...problem(COMPONENTS_FIELD, total === FULL_WEIGHT ? null : 'not_full')];
}

function minimumCode(minimum: number | null): Code {
	return numberCode(minimum, 0, HIGHEST_SCORE);
}

function zeroCode(minimum: number | null): Code {
	return minimumCode(minimum) ?? (minimum === 0 ? null : 'not_zero');
}

function orderCode(
	minimum: number | null,
	previous: number | null,
	broken: 'not_ascending' | 'not_descending'
): Code {
	const ownCode = minimumCode(minimum);
	if (ownCode || minimum === null || previous === null || minimumCode(previous)) return ownCode;
	const isInOrder = broken === 'not_ascending' ? minimum > previous : minimum < previous;
	return isInOrder ? null : broken;
}

function rubricProblems(minimums: SchemeDraft['rubricMinimums']): SchemeProblem[] {
	if (minimums.length !== RUBRIC_GRADE_COUNT) return problem(RUBRIC_FIELD, 'wrong_count');
	return minimums.flatMap((minimum, index) => {
		const previous = minimums[index - 1] ?? null;
		const code = index === 0 ? zeroCode(minimum) : orderCode(minimum, previous, 'not_ascending');
		return problem(`${RUBRIC_FIELD}.${index}`, code);
	});
}

function letterProblems(letters: SchemeDraft['letterGrades']): SchemeProblem[] {
	if (letters.length === 0) return problem(LETTERS_FIELD, REQUIRED);
	const names = nameCodes(letters);
	return letters.flatMap(({ minimum }, index) => {
		const previous = letters[index - 1]?.minimum ?? null;
		const lastCode = index === letters.length - 1 ? zeroCode(minimum) : null;
		return [
			...problem(`${LETTERS_FIELD}.${index}.name`, names[index]),
			...problem(
				`${LETTERS_FIELD}.${index}.minimum`,
				lastCode ?? orderCode(minimum, previous, 'not_descending')
			)
		];
	});
}

function sentRows(list: unknown): Sent[] {
	if (!Array.isArray(list)) return [];
	return list.map((row: unknown) => (row ?? {}) as Sent);
}

function sentText(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

function sentNumber(value: unknown): number | null {
	if (value === undefined || value === null) return null;
	return typeof value === 'number' ? value : Number.NaN;
}

export function schemeDraftOf(body: unknown): SchemeDraft {
	const { components, rubricMinimums, letterGrades } = (body ?? {}) as Sent;
	const minimums: unknown[] = Array.isArray(rubricMinimums) ? rubricMinimums : [];
	return {
		components: sentRows(components).map(({ id, name, weight }) => ({
			id: id === null ? null : sentText(id),
			name: sentText(name),
			weight: sentNumber(weight)
		})),
		rubricMinimums: minimums.map(sentNumber),
		letterGrades: sentRows(letterGrades).map(({ name, minimum }) => ({
			name: sentText(name),
			minimum: sentNumber(minimum)
		}))
	};
}

export function schemeProblems(draft: SchemeDraft): SchemeProblem[] {
	return [
		...componentProblems(draft.components),
		...rubricProblems(draft.rubricMinimums),
		...letterProblems(draft.letterGrades)
	];
}
