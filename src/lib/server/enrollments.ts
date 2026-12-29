import { and, asc, eq } from 'drizzle-orm';
import { sectionNotFound, type SectionView } from '#lib/server/access.ts';
import { ApiError, validationFailed, type ApiErrorField } from '#lib/server/api-error.ts';
import { storedPasswordHash } from '#lib/server/auth.ts';
import { nameProblem } from '#lib/server/catalog.ts';
import { getDb } from '#lib/server/db/client.ts';
import { enrollments, users, type EnrollmentStatus, type UserRole } from '#lib/server/db/schema.ts';
import { CREDENTIAL_PROVIDER } from '#lib/server/login-attempts.ts';
import { internalEmail } from '#lib/server/setup-links.ts';
import { bytesToHex, isPasswordKey } from '#lib/password-key.ts';
import { MAXIMUM_STUDENT_NAME_LENGTH } from '#lib/student-import/classify-rows.ts';
import { STUDENTS_PER_BATCH, STUDENTS_PER_PREVIEW } from '#lib/student-import/send-batches.ts';
import { isValidUsername, normalizeUsername } from '#lib/username.ts';

export type EnrollmentView = {
	id: string;
	student: { id: string; studentNumber: string; name: string };
};

export type StudentPreview = {
	studentNumber: string;
	status: 'new' | 'has_account' | 'enrolled' | 'unavailable';
	accountName: string | null;
};

export type EnrollmentOutcome = 'created' | 'enrolled' | 'already_enrolled' | 'refused';

export type EnrollmentResult = { studentNumber: string; outcome: EnrollmentOutcome };

export type BatchStudent = { studentNumber: string; name: string; passwordKey: string | null };

export type EnrollmentBatch = { importId: string; batchNumber: number; students: BatchStudent[] };

type SqlStatement = { sql: string; params: (string | number)[] };

type StoredBatch = { requestHash: string; outcomes: string };

type Claim = {
	sectionId: string;
	importId: string;
	batchNumber: number;
	claimId: string;
	requestHash: string;
	rows: string;
	now: number;
};

type AccountRow = {
	studentNumber: string;
	name: string | null;
	role: UserRole | null;
	status: EnrollmentStatus | null;
};

const CONFLICT = 409;
const IMPORT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const FOREIGN_KEY_FAILURE = 'FOREIGN KEY constraint failed';
const INVALID = 'invalid';
const STUDENTS_FIELD = 'students';
const NUMBERS_FIELD = 'studentNumbers';

const IS_THIS_BATCH = `section_id = ? and import_id = ? and batch_number = ?`;
const IS_CLAIMED = `exists (select 1 from student_import_batches where ${IS_THIS_BATCH} and claim_id = ?)`;
const HAS_PASSWORD = `entry.value ->> 'passwordHash' is not null`;
const OUTCOMES = `(select json_group_object(entry.value ->> 'studentNumber', case
	when users.id is null and ${HAS_PASSWORD} then 'created'
	when users.id is null or users.role <> 'student' then 'refused'
	when enrollments.status = 'active' then 'already_enrolled'
	else 'enrolled' end)
	from json_each(?) as entry
	left join users on users.username = entry.value ->> 'studentNumber'
	left join enrollments on enrollments.student_id = users.id and enrollments.section_id = ?)`;

function asRecord(value: unknown): Record<string, unknown> {
	return (value ?? {}) as Record<string, unknown>;
}

function listProblem(field: string, values: unknown, maximum: number): ApiErrorField[] {
	if (!Array.isArray(values)) return [{ field, code: INVALID }];
	if (values.length === 0) return [{ field, code: 'required' }];
	return values.length > maximum ? [{ field, code: 'too_many' }] : [];
}

function numberProblems(numbers: string[], fieldAt: (index: number) => string): ApiErrorField[] {
	return numbers.flatMap((studentNumber, index) => {
		const field = fieldAt(index);
		if (!isValidUsername(studentNumber)) return [{ field, code: INVALID }];
		return numbers.indexOf(studentNumber) < index ? [{ field, code: 'duplicate' }] : [];
	});
}

function studentNumberOf(value: unknown): string {
	return typeof value === 'string' ? normalizeUsername(value) : '';
}

export function readStudentNumbers(body: unknown): string[] {
	const { studentNumbers } = asRecord(body);
	const listFields = listProblem(NUMBERS_FIELD, studentNumbers, STUDENTS_PER_PREVIEW);
	if (listFields.length > 0) throw validationFailed(listFields);
	const numbers = (studentNumbers as unknown[]).map(studentNumberOf);
	const fields = numberProblems(numbers, (index) => `${NUMBERS_FIELD}.${index}`);
	if (fields.length > 0) throw validationFailed(fields);
	return numbers;
}

function studentProblems(student: unknown, index: number): ApiErrorField[] {
	const { name, passwordKey } = asRecord(student);
	const at = `${STUDENTS_FIELD}.${index}`;
	const isKeyValid = passwordKey === null || isPasswordKey(passwordKey);
	return [
		...nameProblem(name, MAXIMUM_STUDENT_NAME_LENGTH).map(({ code }) => ({
			field: `${at}.name`,
			code
		})),
		...(isKeyValid ? [] : [{ field: `${at}.passwordKey`, code: INVALID }])
	];
}

export function readEnrollmentBatch(body: unknown): EnrollmentBatch {
	const { importId, batchNumber, students } = asRecord(body);
	const fields = listProblem(STUDENTS_FIELD, students, STUDENTS_PER_BATCH);
	if (typeof importId !== 'string' || !IMPORT_ID.test(importId)) {
		fields.push({ field: 'importId', code: INVALID });
	}
	if (!Number.isSafeInteger(batchNumber) || Number(batchNumber) < 0) {
		fields.push({ field: 'batchNumber', code: INVALID });
	}
	if (fields.length > 0) throw validationFailed(fields);

	const entries = students as BatchStudent[];
	const numbers = entries.map((student) => studentNumberOf(asRecord(student).studentNumber));
	const studentFields = [
		...numberProblems(numbers, (index) => `${STUDENTS_FIELD}.${index}.studentNumber`),
		...entries.flatMap(studentProblems)
	];
	if (studentFields.length > 0) throw validationFailed(studentFields);
	return {
		importId: String(importId),
		batchNumber: Number(batchNumber),
		students: entries.map(({ name, passwordKey }, index) => ({
			studentNumber: numbers[index] ?? '',
			name: name.trim(),
			passwordKey
		}))
	};
}

export function listEnrollments(section: SectionView): Promise<EnrollmentView[]> {
	return getDb()
		.select({
			id: enrollments.id,
			student: { id: users.id, studentNumber: users.username, name: users.name }
		})
		.from(enrollments)
		.innerJoin(users, eq(users.id, enrollments.studentId))
		.where(and(eq(enrollments.sectionId, section.id), eq(enrollments.status, 'active')))
		.orderBy(asc(users.username));
}

function previewStatus({ role, status }: AccountRow): StudentPreview['status'] {
	if (role === null) return 'new';
	if (role !== 'student') return 'unavailable';
	return status === 'active' ? 'enrolled' : 'has_account';
}

export async function previewStudents(
	section: SectionView,
	studentNumbers: string[]
): Promise<StudentPreview[]> {
	const { results } = await getDb()
		.$client.prepare(
			`select entry.value as studentNumber, users.name, users.role, enrollments.status
			from json_each(?) as entry
			left join users on users.username = entry.value
			left join enrollments on enrollments.student_id = users.id and enrollments.section_id = ?
			order by entry.key`
		)
		.bind(JSON.stringify(studentNumbers), section.id)
		.all<AccountRow>();
	return results.map((row) => ({
		studentNumber: row.studentNumber,
		status: previewStatus(row),
		accountName: row.role === 'student' ? row.name : null
	}));
}

function claimStatements(claim: Claim): SqlStatement[] {
	const { sectionId, importId, batchNumber, claimId, requestHash, rows, now } = claim;
	const batchKey = [sectionId, importId, batchNumber];
	return [
		{
			sql: `insert into student_import_batches (section_id, import_id, batch_number, claim_id, request_hash, outcomes, created_at) values (?, ?, ?, ?, ?, ${OUTCOMES}, ?) on conflict (section_id, import_id, batch_number) do nothing`,
			params: [...batchKey, claimId, requestHash, rows, sectionId, now]
		},
		{
			sql: `insert into users (id, name, email, username, display_username, role, must_change_password, created_at, updated_at) select entry.value ->> 'userId', entry.value ->> 'name', entry.value ->> 'email', entry.value ->> 'studentNumber', entry.value ->> 'studentNumber', 'student', 1, ?, ? from json_each(?) as entry where ${HAS_PASSWORD} and ${IS_CLAIMED} on conflict (username) do nothing`,
			params: [now, now, rows, ...batchKey, claimId]
		},
		{
			sql: `insert into accounts (id, account_id, provider_id, user_id, password, created_at, updated_at) select entry.value ->> 'accountId', users.id, ?, users.id, entry.value ->> 'passwordHash', ?, ? from json_each(?) as entry inner join users on users.id = entry.value ->> 'userId' where ${IS_CLAIMED}`,
			params: [CREDENTIAL_PROVIDER, now, now, rows, ...batchKey, claimId]
		},
		{
			sql: `insert into enrollments (id, section_id, student_id, status, created_at, updated_at) select entry.value ->> 'enrollmentId', ?, users.id, 'active', ?, ? from json_each(?) as entry inner join users on users.username = entry.value ->> 'studentNumber' where users.role = 'student' and ${IS_CLAIMED} on conflict (section_id, student_id) do update set status = 'active', updated_at = excluded.updated_at where enrollments.status = 'removed'`,
			params: [sectionId, now, now, rows, ...batchKey, claimId]
		},
		{
			sql: `select request_hash as requestHash, outcomes from student_import_batches where ${IS_THIS_BATCH}`,
			params: batchKey
		}
	];
}

async function sha256(text: string): Promise<string> {
	return bytesToHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

async function newClaim(section: SectionView, batch: EnrollmentBatch): Promise<Claim> {
	const students = await Promise.all(
		batch.students.map(async ({ studentNumber, name, passwordKey }) => ({
			studentNumber,
			name,
			passwordHash: passwordKey === null ? null : await storedPasswordHash(passwordKey)
		}))
	);
	const rows = students.map((student) => {
		const userId = crypto.randomUUID();
		const ids = { userId, accountId: crypto.randomUUID(), enrollmentId: crypto.randomUUID() };
		return { ...student, ...ids, email: internalEmail(userId) };
	});
	return {
		sectionId: section.id,
		importId: batch.importId,
		batchNumber: batch.batchNumber,
		claimId: crypto.randomUUID(),
		requestHash: await sha256(JSON.stringify(students)),
		rows: JSON.stringify(rows),
		now: Date.now()
	};
}

async function runClaim(claim: Claim): Promise<StoredBatch | undefined> {
	const database = getDb().$client;
	try {
		const answers = await database.batch<StoredBatch>(
			claimStatements(claim).map(({ sql, params }) => database.prepare(sql).bind(...params))
		);
		return answers.at(-1)?.results[0];
	} catch (error) {
		const isSectionGone = error instanceof Error && error.message.includes(FOREIGN_KEY_FAILURE);
		throw isSectionGone ? sectionNotFound() : error;
	}
}

export async function enrollStudents(
	section: SectionView,
	batch: EnrollmentBatch
): Promise<EnrollmentResult[]> {
	const claim = await newClaim(section, batch);
	const stored = await runClaim(claim);
	if (stored?.requestHash !== claim.requestHash) {
		throw new ApiError({
			status: CONFLICT,
			code: 'import_batch_mismatch',
			message: 'This batch of the import was already stored with other contents'
		});
	}
	const outcomes = JSON.parse(stored.outcomes) as Record<string, EnrollmentOutcome>;
	return batch.students.map(({ studentNumber }) => ({
		studentNumber,
		outcome: outcomes[studentNumber] ?? 'refused'
	}));
}
