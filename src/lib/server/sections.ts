import { eq } from 'drizzle-orm';
import { sectionNotFound, type SectionView } from '#lib/server/access.ts';
import { validationFailed, type ApiErrorField } from '#lib/server/api-error.ts';
import type { SessionUser } from '#lib/server/auth.ts';
import {
	nameProblem,
	namingOf,
	newRow,
	readNameInput,
	refuseDuplicate,
	refuseWhileInUse,
	violationOf,
	type NameInput
} from '#lib/server/catalog.ts';
import { getDb } from '#lib/server/db/client.ts';
import { courses, programs, sections, terms } from '#lib/server/db/schema.ts';

type SectionInput = { courseId: string; programId: string; termId: string; name: string };
type SectionParts = Pick<SectionView, 'course' | 'program' | 'term'>;

const MAXIMUM_SECTION_NAME_LENGTH = 30;
const PART_FIELDS = ['courseId', 'programId', 'termId'] as const;

export function readSectionName(body: unknown): NameInput {
	return readNameInput(body, MAXIMUM_SECTION_NAME_LENGTH);
}

export function readSectionInput(body: unknown): SectionInput {
	const input = (body ?? {}) as Record<string, unknown>;
	const missingParts = PART_FIELDS.filter((field) => typeof input[field] !== 'string');
	const fields: ApiErrorField[] = [
		...missingParts.map((field) => ({ field, code: 'invalid' })),
		...nameProblem(input.name, MAXIMUM_SECTION_NAME_LENGTH)
	];
	if (fields.length > 0) throw validationFailed(fields);
	const { courseId, programId, termId, name } = input as SectionInput;
	return { courseId, programId, termId, name: name.trim() };
}

async function findParts({ courseId, programId, termId }: SectionInput): Promise<SectionParts> {
	const db = getDb();
	const [[course], [program], [term]] = await db.batch([
		db
			.select({ id: courses.id, name: courses.name, programId: courses.programId })
			.from(courses)
			.where(eq(courses.id, courseId)),
		db
			.select({ id: programs.id, name: programs.name })
			.from(programs)
			.where(eq(programs.id, programId)),
		db
			.select({ id: terms.id, startYear: terms.startYear, parity: terms.parity })
			.from(terms)
			.where(eq(terms.id, termId))
	]);
	const fields: ApiErrorField[] = [];
	if (!course) fields.push({ field: 'courseId', code: 'not_found' });
	if (!program) fields.push({ field: 'programId', code: 'not_found' });
	if (!term) fields.push({ field: 'termId', code: 'not_found' });
	if (!course || !program || !term) throw validationFailed(fields);
	if (course.programId !== null && course.programId !== program.id) {
		throw validationFailed([{ field: 'programId', code: 'course_of_other_program' }]);
	}
	return { course: { id: course.id, name: course.name }, program, term };
}

function namedLecturer({ name, titlePrefix, titleSuffix }: SessionUser): SectionView['lecturer'] {
	return { name, titlePrefix, titleSuffix };
}

export async function createSection(
	lecturer: SessionUser,
	input: SectionInput
): Promise<SectionView> {
	const parts = await findParts(input);
	const { courseId, programId, termId, name } = input;
	const row = { ...newRow(), ...namingOf(name), courseId, programId, termId };
	try {
		await refuseDuplicate('name', () =>
			getDb()
				.insert(sections)
				.values({ ...row, lecturerId: lecturer.id })
		);
	} catch (error) {
		if (violationOf(error) === 'foreign_key') await findParts(input);
		throw error;
	}
	return { id: row.id, name, ...parts, lecturer: namedLecturer(lecturer) };
}

export async function renameSection(
	section: SectionView,
	{ name }: NameInput
): Promise<SectionView> {
	const renamed = await refuseDuplicate('name', () =>
		getDb()
			.update(sections)
			.set({ ...namingOf(name), updatedAt: new Date() })
			.where(eq(sections.id, section.id))
			.returning({ id: sections.id })
	);
	if (renamed.length === 0) throw sectionNotFound();
	return { ...section, name };
}

export async function deleteSection(section: SectionView): Promise<void> {
	const deleted = await refuseWhileInUse(() =>
		getDb().delete(sections).where(eq(sections.id, section.id)).returning({ id: sections.id })
	);
	if (deleted.length === 0) throw sectionNotFound();
}
