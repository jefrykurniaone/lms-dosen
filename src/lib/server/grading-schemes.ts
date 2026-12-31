import { and, eq, notExists, sql, type Placeholder, type SQL, type SQLWrapper } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { schemeDraftOf, schemeProblems, type ValidScheme } from '#lib/scoring/scheme-rules.ts';
import { sectionNotFound } from '#lib/server/access.ts';
import {
	ApiError,
	HTTP_STATUS,
	validationFailed,
	type ApiErrorField
} from '#lib/server/api-error.ts';
import { getDb } from '#lib/server/db/client.ts';
import { compileQuery } from '#lib/server/db/compiled-query.ts';
import {
	assessmentLinks,
	assessments,
	gradingComponents,
	gradingSchemes,
	type StoredLetterGrade
} from '#lib/server/db/grading-schema.ts';
import { sections } from '#lib/server/db/schema.ts';

export type SchemeAssessment = {
	id: string;
	name: string;
	hasRubric: boolean;
	publishedAt: string | null;
	assignmentId: string | null;
};

export type SchemeComponent = {
	id: string;
	name: string;
	weight: number;
	assessments: SchemeAssessment[];
};

export type Scheme = {
	revision: number;
	components: SchemeComponent[];
	rubricMinimums: number[];
	letterGrades: StoredLetterGrade[];
};

export type ParallelSection = { id: string; name: string };

export type SchemeView = { scheme: Scheme | null; parallelSections: ParallelSection[] };

export type SchemeInput = ValidScheme & { revision: number | null };

type SectionRef = { id: string };
type SectionId = string | Placeholder;

type ComponentRow = Omit<SchemeComponent, 'assessments'> & { position: number };
type AssessmentRow = Omit<SchemeAssessment, 'hasRubric' | 'publishedAt'> & {
	componentId: string;
	hasRubric: number;
	publishedAt: number | null;
	position: number;
};
type SectionRow = ParallelSection & { nameKey: string };

const REVISION_BITS = 53;

const parallel = alias(sections, 'parallel');

function hasIdentityOf(table: typeof gradingSchemes | typeof parallel): SQL | undefined {
	return and(
		eq(table.lecturerId, sections.lecturerId),
		eq(table.courseId, sections.courseId),
		eq(table.programId, sections.programId),
		eq(table.termId, sections.termId)
	);
}

export function schemeIdOf(sectionId: SectionId, condition?: SQL) {
	return getDb()
		.select({ id: gradingSchemes.id })
		.from(sections)
		.innerJoin(gradingSchemes, hasIdentityOf(gradingSchemes))
		.where(and(eq(sections.id, sectionId), condition));
}

export function isAssessmentOf(assessmentId: string | SQLWrapper, sectionId: SectionId): SQL {
	const own = getDb()
		.select({ id: assessments.id })
		.from(assessments)
		.where(sql`${assessments.schemeId} in ${schemeIdOf(sectionId)}`);
	return sql`${assessmentId} in ${own}`;
}

function rowsOf<Row>(columns: SQL, source: SQL): SQL<Row[]> {
	const rows = sql<string>`(select json_group_array(json_object(${columns})) from ${source})`;
	return rows.mapWith((json: string) => JSON.parse(json) as Row[]);
}

function componentsOfScheme(): SQL<ComponentRow[]> {
	const { id, name, weight, position, schemeId } = gradingComponents;
	return rowsOf(
		sql`'id', ${id}, 'name', ${name}, 'weight', ${weight}, 'position', ${position}`,
		sql`${gradingComponents} where ${schemeId} = ${gradingSchemes.id}`
	);
}

function assessmentsOfScheme(): SQL<AssessmentRow[]> {
	const { id, componentId, name, hasRubric, publishedAt, position, schemeId } = assessments;
	const isLinkOfSection = and(
		eq(assessmentLinks.assessmentId, id),
		eq(assessmentLinks.sectionId, sections.id)
	);
	return rowsOf(
		sql`'id', ${id}, 'componentId', ${componentId}, 'name', ${name}, 'hasRubric', ${hasRubric}, 'publishedAt', ${publishedAt}, 'position', ${position}, 'assignmentId', ${assessmentLinks.assignmentId}`,
		sql`${assessments} left join ${assessmentLinks} on ${isLinkOfSection} where ${schemeId} = ${gradingSchemes.id}`
	);
}

function parallelSectionsOf(): SQL<SectionRow[]> {
	return rowsOf(
		sql`'id', ${parallel.id}, 'name', ${parallel.name}, 'nameKey', ${parallel.nameKey}`,
		sql`${sections} as ${parallel} where ${hasIdentityOf(parallel)}`
	);
}

const schemeOfSection = compileQuery(() =>
	getDb()
		.select({
			revision: gradingSchemes.revision,
			rubricMinimums: gradingSchemes.rubricMinimums,
			letterGrades: gradingSchemes.letterGrades,
			components: componentsOfScheme(),
			assessments: assessmentsOfScheme(),
			parallelSections: parallelSectionsOf()
		})
		.from(sections)
		.leftJoin(gradingSchemes, hasIdentityOf(gradingSchemes))
		.where(eq(sections.id, sql.placeholder('sectionId')))
);

function byPosition(one: { position: number }, other: { position: number }): number {
	return one.position - other.position;
}

function componentViews(rows: ComponentRow[], assessed: AssessmentRow[]): SchemeComponent[] {
	const ordered = assessed.toSorted(byPosition);
	return rows.toSorted(byPosition).map(({ id, name, weight }) => ({
		id,
		name,
		weight,
		assessments: ordered
			.filter(({ componentId }) => componentId === id)
			.map(({ id, name, hasRubric, publishedAt, assignmentId }) => ({
				id,
				name,
				hasRubric: hasRubric === 1,
				publishedAt: publishedAt === null ? null : new Date(publishedAt).toISOString(),
				assignmentId
			}))
	}));
}

export async function readScheme(section: SectionRef): Promise<SchemeView> {
	const [row] = await schemeOfSection.execute({ sectionId: section.id });
	if (!row) throw sectionNotFound();
	const { revision, rubricMinimums, letterGrades } = row;
	const isSaved = revision !== null && rubricMinimums !== null && letterGrades !== null;
	const components = componentViews(row.components, row.assessments);
	return {
		scheme: isSaved ? { revision, components, rubricMinimums, letterGrades } : null,
		parallelSections: row.parallelSections
			.toSorted((one, other) => (one.nameKey < other.nameKey ? -1 : 1))
			.map(({ id, name }) => ({ id, name }))
	};
}

function readRevision(revision: unknown): number | null {
	if (revision === null || Number.isSafeInteger(revision)) return revision as number | null;
	const code = revision === undefined ? 'required' : 'invalid';
	throw validationFailed([{ field: 'revision', code }]);
}

export function readSchemeInput(body: unknown): SchemeInput {
	const revision = readRevision(((body ?? {}) as { revision?: unknown }).revision);
	const draft = schemeDraftOf(body);
	const fields = schemeProblems(draft);
	if (fields.length > 0) throw validationFailed(fields);
	return { revision, ...(draft as ValidScheme) };
}

function uniqueRevision(): number {
	const [bits = 0n] = crypto.getRandomValues(new BigUint64Array(1));
	return Number(BigInt.asUintN(REVISION_BITS, bits));
}

function keptIdsOf({ components }: SchemeInput): string[] {
	return components.flatMap(({ id }) => (id === null ? [] : [id]));
}

function isListed(ids: readonly string[]): SQL {
	return sql`(select value from json_each(${JSON.stringify(ids)}))`;
}

function isSavable({ id }: SectionRef, input: SchemeInput): SQL | undefined {
	const ids = keptIdsOf(input);
	const isKept = sql`${gradingComponents.id} in ${isListed(ids)}`;
	const isOfScheme = sql`${gradingComponents.schemeId} in ${schemeIdOf(id)}`;
	const areAllKnown = sql`(select count(*) from ${gradingComponents} where ${and(isOfScheme, isKept)}) = ${ids.length}`;
	const inDroppedComponent = getDb()
		.select({ id: assessments.id })
		.from(assessments)
		.where(
			sql`${assessments.schemeId} in ${schemeIdOf(id)} and ${assessments.componentId} not in ${isListed(ids)}`
		);
	return and(areAllKnown, notExists(inDroppedComponent));
}

function insertScheme(section: SectionRef, input: SchemeInput, revision: number) {
	const { lecturerId, courseId, programId, termId } = sections;
	const now = Date.now();
	const identity = sql`${lecturerId}, ${courseId}, ${programId}, ${termId}`;
	const boundaries = sql`${JSON.stringify(input.rubricMinimums)}, ${JSON.stringify(input.letterGrades)}`;
	const condition = and(
		eq(sections.id, section.id),
		notExists(schemeIdOf(section.id)),
		isSavable(section, input)
	);
	return getDb()
		.insert(gradingSchemes)
		.select(
			sql`select ${crypto.randomUUID()}, ${identity}, ${revision}, ${boundaries}, ${now}, ${now} from ${sections} where ${condition}`
		)
		.returning({ id: gradingSchemes.id });
}

function updateScheme(section: SectionRef, input: SchemeInput, seen: number, revision: number) {
	const { rubricMinimums, letterGrades } = input;
	const isSeen = sql`${gradingSchemes.id} in ${schemeIdOf(section.id, eq(gradingSchemes.revision, seen))}`;
	return getDb()
		.update(gradingSchemes)
		.set({ revision, rubricMinimums, letterGrades, updatedAt: new Date() })
		.where(and(isSeen, isSavable(section, input)))
		.returning({ id: gradingSchemes.id });
}

async function write(section: SectionRef, input: SchemeInput): Promise<boolean> {
	const db = getDb();
	const revision = uniqueRevision();
	const written = schemeIdOf(section.id, eq(gradingSchemes.revision, revision));
	const components = input.components.map((row) => ({ ...row, id: row.id ?? crypto.randomUUID() }));
	const ids = isListed(components.map(({ id }) => id));
	const isDropped = sql`${gradingComponents.schemeId} in ${written} and ${gradingComponents.id} not in ${ids}`;
	const [stored] = await db.batch([
		input.revision === null
			? insertScheme(section, input, revision)
			: updateScheme(section, input, input.revision, revision),
		db.delete(gradingComponents).where(isDropped),
		db
			.insert(gradingComponents)
			.select(
				sql`select item.value ->> 'id', written.id, item.value ->> 'name', item.value ->> 'weight', item.key from ${written} as written, json_each(${JSON.stringify(components)}) as item where true`
			)
			.onConflictDoUpdate({
				target: gradingComponents.id,
				set: {
					name: sql`excluded.name`,
					weight: sql`excluded.weight`,
					position: sql`excluded.position`
				}
			})
	]);
	return stored.length > 0;
}

function conflict(code: string, message: string, fields: ApiErrorField[] = []): ApiError {
	return new ApiError({ status: HTTP_STATUS.CONFLICT, code, message, fields });
}

async function refusalOf(section: SectionRef, input: SchemeInput): Promise<ApiError> {
	const { scheme } = await readScheme(section);
	if ((scheme?.revision ?? null) !== input.revision) {
		return conflict('grading_scheme_changed', 'The scheme is not the one the sender has seen');
	}
	const current = scheme?.components ?? [];
	const unknown = input.components.flatMap(({ id }, index) => {
		const isKnown = id === null || current.some((component) => component.id === id);
		return isKnown ? [] : [{ field: `components.${index}.id`, code: 'unavailable' }];
	});
	if (unknown.length > 0) return validationFailed(unknown);
	const kept = keptIdsOf(input);
	const dropped = current.filter(({ id }) => !kept.includes(id));
	const inUse = dropped.filter(({ assessments }) => assessments.length > 0);
	return conflict(
		'component_in_use',
		'A component that still holds assessments cannot be deleted',
		inUse.map(({ id }) => ({ field: `components.${id}`, code: 'in_use' }))
	);
}

export async function saveScheme(section: SectionRef, input: SchemeInput): Promise<SchemeView> {
	if (!(await write(section, input))) throw await refusalOf(section, input);
	return readScheme(section);
}
