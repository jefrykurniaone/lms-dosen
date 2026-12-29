import { and, asc, eq, ne, type SQL } from 'drizzle-orm';
import type { SectionView } from '#lib/server/access.ts';
import { ApiError, validationFailed } from '#lib/server/api-error.ts';
import { getDb } from '#lib/server/db/client.ts';
import {
	ENROLLMENT_STATUSES,
	enrollments,
	users,
	type EnrollmentStatus
} from '#lib/server/db/schema.ts';
import type { EnrollmentView } from '#lib/server/enrollments.ts';

const NOT_FOUND = 404;
const STATUS_FIELD = 'status';
const ENROLLMENT_VIEW = {
	id: enrollments.id,
	student: { id: users.id, studentNumber: users.username, name: users.name }
};

export function enrollmentNotFound(): ApiError {
	return new ApiError({
		status: NOT_FOUND,
		code: 'enrollment_not_found',
		message: 'This section has no such enrollment'
	});
}

function invalidStatus(): ApiError {
	return validationFailed([{ field: STATUS_FIELD, code: 'invalid' }]);
}

export function readListedStatus(query: URLSearchParams): EnrollmentStatus {
	const status = query.get(STATUS_FIELD);
	if (status === null) return 'active';
	if (status !== 'removed') throw invalidStatus();
	return status;
}

export function readStatusChange(body: unknown): EnrollmentStatus {
	const { status } = (body ?? {}) as Record<string, unknown>;
	const known = ENROLLMENT_STATUSES.find((candidate) => candidate === status);
	if (!known) throw invalidStatus();
	return known;
}

function viewsWhere(condition: SQL | undefined) {
	return getDb()
		.select(ENROLLMENT_VIEW)
		.from(enrollments)
		.innerJoin(users, eq(users.id, enrollments.studentId))
		.where(condition)
		.orderBy(asc(users.username));
}

export function listEnrollments(
	section: SectionView,
	status: EnrollmentStatus
): Promise<EnrollmentView[]> {
	return viewsWhere(and(eq(enrollments.sectionId, section.id), eq(enrollments.status, status)));
}

export async function changeEnrollmentStatus(
	section: SectionView,
	enrollmentId: string,
	status: EnrollmentStatus
): Promise<EnrollmentView> {
	const isThisEnrollment = and(
		eq(enrollments.id, enrollmentId),
		eq(enrollments.sectionId, section.id)
	);
	await getDb()
		.update(enrollments)
		.set({ status, updatedAt: new Date() })
		.where(and(isThisEnrollment, ne(enrollments.status, status)));
	const [enrollment] = await viewsWhere(isThisEnrollment);
	if (!enrollment) throw enrollmentNotFound();
	return enrollment;
}
