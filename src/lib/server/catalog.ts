import { asc, desc, eq } from 'drizzle-orm';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { ApiError, validationFailed, type ApiErrorField } from '#lib/server/api-error.ts';
import { getDb } from '#lib/server/db/client.ts';
import { courses, programs, TERM_PARITIES, terms, type TermParity } from '#lib/server/db/schema.ts';

export type Program = { id: string; name: string };
export type Course = { id: string; name: string; programId: string | null };
export type Term = { id: string; startYear: number; parity: TermParity };

export type NameInput = { name: string };
export type CourseInput = { name: string; programId: string | null };
export type TermInput = { startYear: number; parity: TermParity };

type Violation = 'unique' | 'foreign_key';

const MAXIMUM_NAME_LENGTH = 100;
const FIRST_YEAR = 2000;
const LAST_YEAR = 2099;
const CONFLICT = 409;
const NOT_FOUND = 404;
const NAME_FIELD = 'name';
const START_YEAR_FIELD = 'startYear';
const INVALID = 'invalid';
const TERM_FIELDS = [START_YEAR_FIELD, 'parity'] as const;
const UNIQUE = 'unique';
const FOREIGN_KEY = 'foreign_key';
const VIOLATIONS: [Violation, string][] = [
	[UNIQUE, 'UNIQUE constraint failed'],
	[FOREIGN_KEY, 'FOREIGN KEY constraint failed']
];

const PROGRAM = { id: programs.id, name: programs.name };
const COURSE = { id: courses.id, name: courses.name, programId: courses.programId };
const TERM = { id: terms.id, startYear: terms.startYear, parity: terms.parity };

export function nameKey(name: string): string {
	return name
		.normalize('NFKC')
		.replace(/\p{Cf}/gu, '')
		.replace(/[\s\p{Cc}]+/gu, ' ')
		.trim()
		.toLowerCase();
}

export function namingOf(name: string): { name: string; nameKey: string } {
	return { name, nameKey: nameKey(name) };
}

export function newRow(): { id: string; createdAt: Date; updatedAt: Date } {
	const now = new Date();
	return { id: crypto.randomUUID(), createdAt: now, updatedAt: now };
}

export function violationOf(error: unknown): Violation | null {
	if (!(error instanceof DrizzleQueryError)) return null;
	const databaseMessage = error.cause?.message ?? '';
	const violation = VIOLATIONS.find(([, message]) => databaseMessage.includes(message));
	return violation?.[0] ?? null;
}

export function alreadyExists(field: string): ApiError {
	return new ApiError({
		status: CONFLICT,
		code: 'already_exists',
		message: 'The same record already exists',
		fields: [{ field, code: 'taken' }]
	});
}

export async function refuseDuplicate<T>(field: string, write: () => Promise<T>): Promise<T> {
	try {
		return await write();
	} catch (error) {
		throw violationOf(error) === UNIQUE ? alreadyExists(field) : error;
	}
}

export async function refuseWhileInUse<T>(remove: () => Promise<T>): Promise<T> {
	try {
		return await remove();
	} catch (error) {
		if (violationOf(error) !== FOREIGN_KEY) throw error;
		throw new ApiError({
			status: CONFLICT,
			code: 'in_use',
			message: 'The record is still used by other data'
		});
	}
}

function foundOrThrow<T>(rows: T[], resource: string): T {
	const [row] = rows;
	if (row) return row;
	throw new ApiError({
		status: NOT_FOUND,
		code: `${resource}_not_found`,
		message: `The ${resource} does not exist`
	});
}

export function nameProblem(value: unknown, maximum = MAXIMUM_NAME_LENGTH): ApiErrorField[] {
	if (typeof value !== 'string' || nameKey(value) === '') {
		return [{ field: NAME_FIELD, code: 'required' }];
	}
	return value.trim().length > maximum ? [{ field: NAME_FIELD, code: 'too_long' }] : [];
}

export function readNameInput(body: unknown, maximum = MAXIMUM_NAME_LENGTH): NameInput {
	const { name } = (body ?? {}) as Record<string, unknown>;
	const fields = nameProblem(name, maximum);
	if (typeof name !== 'string' || fields.length > 0) throw validationFailed(fields);
	return { name: name.trim() };
}

export function readCourseInput(body: unknown): CourseInput {
	const { name, programId } = (body ?? {}) as Record<string, unknown>;
	const fields = nameProblem(name);
	const isProgramValid = programId === null || typeof programId === 'string';
	if (!isProgramValid) fields.push({ field: 'programId', code: INVALID });
	if (typeof name !== 'string' || !isProgramValid || fields.length > 0) {
		throw validationFailed(fields);
	}
	return { name: name.trim(), programId };
}

function isStartYear(value: unknown): value is number {
	return (
		typeof value === 'number' &&
		Number.isInteger(value) &&
		value >= FIRST_YEAR &&
		value <= LAST_YEAR
	);
}

function parityOf(value: unknown): TermParity | undefined {
	return TERM_PARITIES.find((known) => known === value);
}

export function readTermInput(body: unknown): TermInput {
	const { startYear, parity } = (body ?? {}) as Record<string, unknown>;
	const knownParity = parityOf(parity);
	const fields: ApiErrorField[] = [];
	if (!isStartYear(startYear)) fields.push({ field: START_YEAR_FIELD, code: INVALID });
	if (!knownParity) fields.push({ field: 'parity', code: INVALID });
	if (!isStartYear(startYear) || !knownParity) throw validationFailed(fields);
	return { startYear, parity: knownParity };
}

function invalidFields(names: readonly string[]): ApiError {
	return validationFailed(names.map((field) => ({ field, code: INVALID })));
}

export function readTermChange(body: unknown): Partial<TermInput> {
	const sent = (body ?? {}) as Record<string, unknown>;
	const change = {
		startYear: isStartYear(sent.startYear) ? sent.startYear : undefined,
		parity: parityOf(sent.parity)
	};
	const given = TERM_FIELDS.filter((field) => sent[field] !== undefined);
	if (given.length === 0) throw invalidFields(TERM_FIELDS);
	const refused = given.filter((field) => change[field] === undefined);
	if (refused.length > 0) throw invalidFields(refused);
	return change;
}

export function listPrograms(): Promise<Program[]> {
	return getDb().select(PROGRAM).from(programs).orderBy(asc(programs.nameKey));
}

export async function createProgram({ name }: NameInput): Promise<Program> {
	const row = { ...newRow(), ...namingOf(name) };
	await refuseDuplicate(NAME_FIELD, () => getDb().insert(programs).values(row));
	return { id: row.id, name };
}

export async function renameProgram(id: string, { name }: NameInput): Promise<Program> {
	const change = { ...namingOf(name), updatedAt: new Date() };
	const rows = await refuseDuplicate(NAME_FIELD, () =>
		getDb().update(programs).set(change).where(eq(programs.id, id)).returning(PROGRAM)
	);
	return foundOrThrow(rows, 'program');
}

export async function deleteProgram(id: string): Promise<void> {
	const rows = await refuseWhileInUse(() =>
		getDb().delete(programs).where(eq(programs.id, id)).returning(PROGRAM)
	);
	foundOrThrow(rows, 'program');
}

export function listCourses(): Promise<Course[]> {
	return getDb().select(COURSE).from(courses).orderBy(asc(courses.nameKey), asc(courses.programId));
}

export async function createCourse({ name, programId }: CourseInput): Promise<Course> {
	const row = { ...newRow(), ...namingOf(name), programId };
	try {
		await refuseDuplicate(NAME_FIELD, () => getDb().insert(courses).values(row));
	} catch (error) {
		if (violationOf(error) !== FOREIGN_KEY) throw error;
		throw validationFailed([{ field: 'programId', code: 'not_found' }]);
	}
	return { id: row.id, name, programId };
}

export async function renameCourse(id: string, { name }: NameInput): Promise<Course> {
	const change = { ...namingOf(name), updatedAt: new Date() };
	const rows = await refuseDuplicate(NAME_FIELD, () =>
		getDb().update(courses).set(change).where(eq(courses.id, id)).returning(COURSE)
	);
	return foundOrThrow(rows, 'course');
}

export async function deleteCourse(id: string): Promise<void> {
	const rows = await refuseWhileInUse(() =>
		getDb().delete(courses).where(eq(courses.id, id)).returning(COURSE)
	);
	foundOrThrow(rows, 'course');
}

export function listTerms(): Promise<Term[]> {
	return getDb().select(TERM).from(terms).orderBy(desc(terms.startYear), asc(terms.parity));
}

export async function createTerm(input: TermInput): Promise<Term> {
	const row = { ...newRow(), ...input };
	await refuseDuplicate(START_YEAR_FIELD, () => getDb().insert(terms).values(row));
	return { id: row.id, ...input };
}

export async function changeTerm(id: string, input: Partial<TermInput>): Promise<Term> {
	const change = { ...input, updatedAt: new Date() };
	const rows = await refuseDuplicate(START_YEAR_FIELD, () =>
		getDb().update(terms).set(change).where(eq(terms.id, id)).returning(TERM)
	);
	return foundOrThrow(rows, 'term');
}

export async function deleteTerm(id: string): Promise<void> {
	const rows = await refuseWhileInUse(() =>
		getDb().delete(terms).where(eq(terms.id, id)).returning(TERM)
	);
	foundOrThrow(rows, 'term');
}
