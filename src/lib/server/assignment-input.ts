import { ATTACHMENTS_PER_ASSIGNMENT } from '#lib/file-rules.ts';
import { MAXIMUM_TITLE_LENGTH } from '#lib/file-upload.ts';
import { validationFailed, type ApiErrorField } from '#lib/server/api-error.ts';
import { nameKey } from '#lib/server/catalog.ts';
import { ASSIGNMENT_KINDS, type AssignmentKind } from '#lib/server/db/coursework-schema.ts';

export type AssignmentInput = {
	title: string;
	instructions: string;
	kind: AssignmentKind;
	dueAt: Date;
	attachmentFileIds: string[];
};

export type AssignmentChange = Partial<AssignmentInput & { isClosed: boolean }>;

type Sent = Record<string, unknown>;
type Field = keyof AssignmentInput | 'isClosed';

export const MAXIMUM_INSTRUCTIONS_LENGTH = 10_000;

const REQUIRED = 'required';
const INVALID = 'invalid';
const TOO_LONG = 'too_long';
const INPUT_FIELDS = ['title', 'instructions', 'kind', 'dueAt', 'attachmentFileIds'] as const;
const CHANGE_FIELDS = [...INPUT_FIELDS, 'isClosed'] as const;
const ISO_MOMENT =
	/^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

function momentOf(value: unknown): Date | null {
	const day = typeof value === 'string' ? ISO_MOMENT.exec(value)?.[1] : undefined;
	if (!day) return null;
	const midnight = new Date(`${day}T00:00:00Z`);
	const isRealDay = !Number.isNaN(midnight.getTime()) && midnight.toISOString().startsWith(day);
	return isRealDay ? new Date(value as string) : null;
}

function titleProblem(value: unknown): string | null {
	if (typeof value !== 'string' || nameKey(value) === '') return REQUIRED;
	return value.trim().length > MAXIMUM_TITLE_LENGTH ? TOO_LONG : null;
}

function instructionsProblem(value: unknown): string | null {
	if (typeof value !== 'string') return REQUIRED;
	return value.length > MAXIMUM_INSTRUCTIONS_LENGTH ? TOO_LONG : null;
}

function dueAtProblem(value: unknown): string | null {
	if (typeof value !== 'string' || value === '') return REQUIRED;
	return momentOf(value) ? null : INVALID;
}

function attachmentsProblem(value: unknown): string | null {
	if (!Array.isArray(value)) return INVALID;
	if (value.length > ATTACHMENTS_PER_ASSIGNMENT) return 'too_many';
	const isIdList = value.every((id) => typeof id === 'string' && id !== '');
	return isIdList && new Set(value).size === value.length ? null : INVALID;
}

const PROBLEMS: Record<Field, (value: unknown) => string | null> = {
	title: titleProblem,
	instructions: instructionsProblem,
	kind: (value) => (ASSIGNMENT_KINDS.some((kind) => kind === value) ? null : INVALID),
	dueAt: dueAtProblem,
	attachmentFileIds: attachmentsProblem,
	isClosed: (value) => (typeof value === 'boolean' ? null : INVALID)
};

function problemsOf(sent: Sent, fields: readonly Field[]): ApiErrorField[] {
	return fields.flatMap((field) => {
		const code = PROBLEMS[field](sent[field]);
		return code ? [{ field, code }] : [];
	});
}

function valueOf(field: Field, value: unknown): unknown {
	if (field === 'title') return (value as string).trim();
	return field === 'dueAt' ? momentOf(value) : value;
}

function valuesOf(sent: Sent, fields: readonly Field[]): AssignmentChange {
	return Object.fromEntries(fields.map((field) => [field, valueOf(field, sent[field])]));
}

export function readAssignmentInput(body: unknown, now: Date): AssignmentInput {
	const sent = (body ?? {}) as Sent;
	const fields = problemsOf(sent, INPUT_FIELDS);
	const dueAt = momentOf(sent.dueAt);
	if (dueAt && dueAt <= now) fields.push({ field: 'dueAt', code: 'not_future' });
	if (fields.length > 0) throw validationFailed(fields);
	return valuesOf(sent, INPUT_FIELDS) as AssignmentInput;
}

export function readAssignmentChange(body: unknown): AssignmentChange {
	const sent = (body ?? {}) as Sent;
	const given = CHANGE_FIELDS.filter((field) => sent[field] !== undefined);
	if (given.length === 0) {
		throw validationFailed(CHANGE_FIELDS.map((field) => ({ field, code: INVALID })));
	}
	const fields = problemsOf(sent, given);
	if (fields.length > 0) throw validationFailed(fields);
	return valuesOf(sent, given);
}
