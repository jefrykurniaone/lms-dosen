import { and, eq, exists, sql, type SQL } from 'drizzle-orm';
import { validationFailed, type ApiErrorField } from '#lib/server/api-error.ts';
import {
	assessmentLinked,
	assessmentNotFound,
	insertNewLink,
	isUnlinkedAssignment
} from '#lib/server/assessment-links.ts';
import {
	alreadyExists,
	nameKey,
	nameProblem,
	namingOf,
	refuseDuplicate
} from '#lib/server/catalog.ts';
import { assignments } from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { assessmentLinks, assessments, gradingComponents } from '#lib/server/db/grading-schema.ts';
import { isAssessmentOf, schemeIdOf, type SchemeAssessment } from '#lib/server/grading-schemes.ts';

export type AssessmentView = SchemeAssessment & { componentId: string };

export type AssessmentInput = {
	componentId: string;
	name: string;
	hasRubric: boolean;
	assignmentId: string | null;
};

export type AssessmentChange = Partial<Omit<AssessmentInput, 'assignmentId'>> & {
	isPublished?: boolean;
};

type Field = keyof AssessmentInput | 'isPublished';

const FOUND = { found: sql`1` };
const NAME_FIELD = 'name';
const COMPONENT_FIELD = 'componentId';
const RUBRIC_FIELD = 'hasRubric';
const ASSIGNMENT_FIELD = 'assignmentId';
const INPUT_FIELDS: Field[] = [NAME_FIELD, COMPONENT_FIELD, RUBRIC_FIELD, ASSIGNMENT_FIELD];
const CHANGE_FIELDS: Field[] = [NAME_FIELD, COMPONENT_FIELD, RUBRIC_FIELD, 'isPublished'];

function problemOf(field: Field, value: unknown, isValid: boolean): ApiErrorField[] {
	if (isValid) return [];
	return [{ field, code: value === undefined ? 'required' : 'invalid' }];
}

function isId(value: unknown): boolean {
	return typeof value === 'string' && value !== '';
}

const PROBLEMS: Record<Field, (value: unknown) => ApiErrorField[]> = {
	name: (value) => nameProblem(value),
	componentId: (value) => problemOf(COMPONENT_FIELD, value, isId(value)),
	hasRubric: (value) => problemOf(RUBRIC_FIELD, value, typeof value === 'boolean'),
	isPublished: (value) => problemOf('isPublished', value, typeof value === 'boolean'),
	assignmentId: (value) => problemOf(ASSIGNMENT_FIELD, value, value === null || isId(value))
};

function readFields(sent: Record<string, unknown>, fields: Field[]): Record<string, unknown> {
	const problems = fields.flatMap((field) => PROBLEMS[field](sent[field]));
	if (problems.length > 0) throw validationFailed(problems);
	return Object.fromEntries(
		fields.map((field) => {
			const value = sent[field];
			return [field, field === NAME_FIELD ? String(value).trim() : value];
		})
	);
}

export function readAssessmentInput(body: unknown): AssessmentInput {
	const sent = (body ?? {}) as Record<string, unknown>;
	return readFields(sent, INPUT_FIELDS) as AssessmentInput;
}

export function readAssessmentChange(body: unknown): AssessmentChange {
	const sent = (body ?? {}) as Record<string, unknown>;
	const given = CHANGE_FIELDS.filter((field) => sent[field] !== undefined);
	return readFields(sent, given.length > 0 ? given : CHANGE_FIELDS);
}

function unavailable(field: Field) {
	return validationFailed([{ field, code: 'unavailable' }]);
}

function isComponentOf(componentId: string, sectionId: string): SQL | undefined {
	return and(
		eq(gradingComponents.id, componentId),
		sql`${gradingComponents.schemeId} in ${schemeIdOf(sectionId)}`
	);
}

function isComponentBeside(componentId: string): SQL {
	const isBeside = and(
		eq(gradingComponents.id, componentId),
		eq(gradingComponents.schemeId, assessments.schemeId)
	);
	return exists(getDb().select(FOUND).from(gradingComponents).where(isBeside));
}

async function findAssessment(sectionId: string, assessmentId: string): Promise<AssessmentView> {
	const isLinkOfSection = and(
		eq(assessmentLinks.assessmentId, assessments.id),
		eq(assessmentLinks.sectionId, sectionId)
	);
	const [row] = await getDb()
		.select({
			id: assessments.id,
			componentId: assessments.componentId,
			name: assessments.name,
			hasRubric: assessments.hasRubric,
			publishedAt: assessments.publishedAt,
			assignmentId: assessmentLinks.assignmentId
		})
		.from(assessments)
		.leftJoin(assessmentLinks, isLinkOfSection)
		.where(and(eq(assessments.id, assessmentId), isAssessmentOf(assessmentId, sectionId)));
	if (!row) throw assessmentNotFound();
	return { ...row, publishedAt: row.publishedAt?.toISOString() ?? null };
}

function insertAssessment(
	id: string,
	sectionId: string,
	{ componentId, name, hasRubric }: AssessmentInput,
	condition: SQL | undefined
) {
	const named = namingOf(name);
	const now = Date.now();
	const last = sql`(select coalesce(max(${assessments.position}), -1) from ${assessments} where ${assessments.schemeId} = ${gradingComponents.schemeId})`;
	const isAllowed = and(isComponentOf(componentId, sectionId), condition);
	return getDb()
		.insert(assessments)
		.select(
			sql`select ${id}, ${gradingComponents.schemeId}, ${gradingComponents.id}, ${named.name}, ${named.nameKey}, ${Number(hasRubric)}, ${last} + 1, null, ${now}, ${now} from ${gradingComponents} where ${isAllowed}`
		)
		.returning({ id: assessments.id });
}

async function refuseTwin<T>(sectionId: string, name: string, write: () => Promise<T>): Promise<T> {
	try {
		return await write();
	} catch (error) {
		const isTwin = and(
			eq(assessments.nameKey, nameKey(name)),
			sql`${assessments.schemeId} in ${schemeIdOf(sectionId)}`
		);
		const twins = await getDb().select(FOUND).from(assessments).where(isTwin);
		throw twins.length > 0 ? alreadyExists(NAME_FIELD) : error;
	}
}

async function creationRefusalOf(sectionId: string, input: AssessmentInput) {
	const { componentId, assignmentId } = input;
	const db = getDb();
	const component = await db
		.select(FOUND)
		.from(gradingComponents)
		.where(isComponentOf(componentId, sectionId));
	if (component.length === 0) return unavailable(COMPONENT_FIELD);
	if (assignmentId === null) return assessmentLinked();
	const isOfSection = and(eq(assignments.id, assignmentId), eq(assignments.sectionId, sectionId));
	const assignment = await db.select(FOUND).from(assignments).where(isOfSection);
	return assignment.length === 0 ? unavailable(ASSIGNMENT_FIELD) : assessmentLinked();
}

export async function createAssessment(
	sectionId: string,
	input: AssessmentInput
): Promise<AssessmentView> {
	const db = getDb();
	const id = crypto.randomUUID();
	const { name, assignmentId } = input;
	const target = assignmentId === null ? null : { sectionId, assignmentId };
	const isFree = target ? isUnlinkedAssignment(target) : undefined;
	const insert = insertAssessment(id, sectionId, input, isFree);
	const inserted = await refuseTwin(sectionId, name, async () => {
		const written = target ? db.batch([insert, insertNewLink(target, id)]) : db.batch([insert]);
		const [rows] = await written;
		return rows;
	});
	if (inserted.length === 0) throw await creationRefusalOf(sectionId, input);
	return findAssessment(sectionId, id);
}

function publishedAtFor(isPublished: boolean | undefined, now: Date) {
	if (isPublished === undefined) return undefined;
	return isPublished ? sql`coalesce(${assessments.publishedAt}, ${now.getTime()})` : null;
}

export async function changeAssessment(
	sectionId: string,
	assessmentId: string,
	{ name, componentId, hasRubric, isPublished }: AssessmentChange
): Promise<AssessmentView> {
	const now = new Date();
	const condition = and(
		eq(assessments.id, assessmentId),
		isAssessmentOf(assessmentId, sectionId),
		componentId === undefined ? undefined : isComponentBeside(componentId)
	);
	const change = {
		...(name === undefined ? {} : namingOf(name)),
		componentId,
		hasRubric,
		publishedAt: publishedAtFor(isPublished, now),
		updatedAt: now
	};
	const written = await refuseDuplicate(NAME_FIELD, () =>
		getDb().update(assessments).set(change).where(condition).returning({ id: assessments.id })
	);
	const changed = await findAssessment(sectionId, assessmentId);
	if (written.length === 0) throw unavailable(COMPONENT_FIELD);
	return changed;
}
