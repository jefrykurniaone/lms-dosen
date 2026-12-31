import { and, asc, desc, eq, exists, sql, type Placeholder, type SQL } from 'drizzle-orm';
import type { TitledName } from '#lib/display-name.ts';
import { ApiError, apiErrorForStatus, HTTP_STATUS } from '#lib/server/api-error.ts';
import { requireSession, type SessionUser } from '#lib/server/auth.ts';
import { getDb } from '#lib/server/db/client.ts';
import { compileQuery, type CompiledQuery } from '#lib/server/db/compiled-query.ts';
import {
	courses,
	enrollments,
	programs,
	sections,
	terms,
	users,
	type TermParity,
	type UserRole
} from '#lib/server/db/schema.ts';

export type SectionView = {
	id: string;
	name: string;
	course: { id: string; name: string };
	program: { id: string; name: string };
	term: { id: string; startYear: number; parity: TermParity };
	lecturer: TitledName;
};

export type SectionAccess = { user: SessionUser; section: SectionView };

const SECTION_VIEW = {
	id: sections.id,
	name: sections.name,
	course: { id: courses.id, name: courses.name },
	program: { id: programs.id, name: programs.name },
	term: { id: terms.id, startYear: terms.startYear, parity: terms.parity },
	lecturer: { name: users.name, titlePrefix: users.titlePrefix, titleSuffix: users.titleSuffix }
};

const MAY_OPEN: Record<UserRole, (userId: string | Placeholder) => SQL> = {
	lecturer: (userId) => eq(sections.lecturerId, userId),
	student: (userId) => {
		const isActivelyEnrolled = and(
			eq(enrollments.sectionId, sections.id),
			eq(enrollments.studentId, userId),
			eq(enrollments.status, 'active')
		);
		return exists(
			getDb()
				.select({ found: sql`1` })
				.from(enrollments)
				.where(isActivelyEnrolled)
		);
	}
};

export function sectionNotFound(): ApiError {
	return new ApiError({
		status: HTTP_STATUS.NOT_FOUND,
		code: 'section_not_found',
		message: 'Section does not exist or is not open to this account'
	});
}

function sectionsOpenTo(role: UserRole, userId: string | Placeholder, condition?: SQL) {
	return getDb()
		.select(SECTION_VIEW)
		.from(sections)
		.innerJoin(courses, eq(courses.id, sections.courseId))
		.innerJoin(programs, eq(programs.id, sections.programId))
		.innerJoin(terms, eq(terms.id, sections.termId))
		.innerJoin(users, eq(users.id, sections.lecturerId))
		.where(and(MAY_OPEN[role](userId), condition))
		.orderBy(
			desc(terms.startYear),
			asc(terms.parity),
			asc(courses.nameKey),
			asc(programs.nameKey),
			asc(sections.nameKey)
		);
}

function sectionOpenTo(role: UserRole): CompiledQuery<SectionView[]> {
	return compileQuery(() =>
		sectionsOpenTo(role, sql.placeholder('userId'), eq(sections.id, sql.placeholder('sectionId')))
	);
}

const SECTION_OPEN_TO: Record<UserRole, CompiledQuery<SectionView[]>> = {
	lecturer: sectionOpenTo('lecturer'),
	student: sectionOpenTo('student')
};

function assertLecturer(user: SessionUser): void {
	if (user.role !== 'lecturer') throw apiErrorForStatus(HTTP_STATUS.FORBIDDEN);
}

export async function requireLecturer(headers: Headers): Promise<SessionUser> {
	const user = await requireSession(headers);
	assertLecturer(user);
	return user;
}

export async function listOpenSections(headers: Headers): Promise<SectionView[]> {
	const { role, id } = await requireSession(headers);
	return sectionsOpenTo(role, id);
}

export async function openSection(headers: Headers, sectionId: string): Promise<SectionAccess> {
	const user = await requireSession(headers);
	const [section] = await SECTION_OPEN_TO[user.role].execute({ userId: user.id, sectionId });
	if (!section) throw sectionNotFound();
	return { user, section };
}

export async function manageSection(headers: Headers, sectionId: string): Promise<SectionAccess> {
	const access = await openSection(headers, sectionId);
	assertLecturer(access.user);
	return access;
}
