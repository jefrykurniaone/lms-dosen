import { apiRequest } from '#lib/api-client.ts';
import { generatePassword } from '#lib/generated-password.ts';
import { derivePasswordKey } from '#lib/password-key.ts';
import type {
	BatchStudent,
	EnrollmentOutcome,
	EnrollmentResult,
	StudentPreview
} from '#lib/server/enrollments.ts';

export type StudentToEnroll = { studentNumber: string; name: string; hasAccount: boolean };

export type EnrolledStudent = {
	studentNumber: string;
	name: string;
	outcome: EnrollmentOutcome;
	password: string | null;
};

type PendingStudent = {
	studentNumber: string;
	name: string;
	password: string | null;
	passwordKey: string | null;
};

type PendingBatch = { batchNumber: number; students: PendingStudent[] };

export type ImportRun = {
	readonly sectionId: string;
	readonly importId: string;
	readonly total: number;
	preparedCount: number;
	readonly pending: PendingBatch[];
	readonly enrolled: EnrolledStudent[];
};

export const STUDENTS_PER_BATCH = 10;
export const STUDENTS_PER_PREVIEW = 100;

function chunksOf<T>(items: T[], size: number): T[][] {
	return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
		items.slice(index * size, (index + 1) * size)
	);
}

export async function fetchPreviews(
	sectionId: string,
	studentNumbers: string[]
): Promise<StudentPreview[]> {
	const previews: StudentPreview[] = [];
	for (const chunk of chunksOf(studentNumbers, STUDENTS_PER_PREVIEW)) {
		const { students } = await apiRequest<{ students: StudentPreview[] }>(
			`/api/sections/${sectionId}/enrollment-previews`,
			{ method: 'POST', body: { studentNumbers: chunk } }
		);
		previews.push(...students);
	}
	return previews;
}

export function startImport(sectionId: string, students: StudentToEnroll[]): ImportRun {
	const pendingStudents = students.map(({ studentNumber, name, hasAccount }) => ({
		studentNumber,
		name,
		password: hasAccount ? null : generatePassword(),
		passwordKey: null
	}));
	const pending = chunksOf<PendingStudent>(pendingStudents, STUDENTS_PER_BATCH).map(
		(batchStudents, batchNumber) => ({ batchNumber, students: batchStudents })
	);
	const importId = crypto.randomUUID();
	return { sectionId, importId, total: students.length, preparedCount: 0, pending, enrolled: [] };
}

export function isFinished(run: ImportRun): boolean {
	return run.pending.length === 0;
}

export function stopImport(run: ImportRun): void {
	run.pending.splice(0);
}

export function numbersWithOutcome(run: ImportRun, wanted: EnrollmentOutcome): string[] {
	return run.enrolled
		.filter(({ outcome }) => outcome === wanted)
		.map(({ studentNumber }) => studentNumber);
}

export function newPasswords(run: ImportRun): (EnrolledStudent & { password: string })[] {
	return run.enrolled.filter(
		(student): student is EnrolledStudent & { password: string } => student.password !== null
	);
}

function toBatchStudent({ studentNumber, name, passwordKey }: PendingStudent): BatchStudent {
	return { studentNumber, name, passwordKey };
}

async function sendBatch(run: ImportRun, batch: PendingBatch): Promise<EnrolledStudent[]> {
	const { results } = await apiRequest<{ results: EnrollmentResult[] }>(
		`/api/sections/${run.sectionId}/enrollments`,
		{
			method: 'POST',
			body: {
				importId: run.importId,
				batchNumber: batch.batchNumber,
				students: batch.students.map(toBatchStudent)
			}
		}
	);
	const outcomes = new Map(results.map(({ studentNumber, outcome }) => [studentNumber, outcome]));
	return batch.students.map(({ studentNumber, name, password }) => {
		const outcome = outcomes.get(studentNumber) ?? 'refused';
		return { studentNumber, name, outcome, password: outcome === 'created' ? password : null };
	});
}

async function prepareBatch(run: ImportRun, batch: PendingBatch): Promise<void> {
	run.preparedCount = run.enrolled.length;
	for (const student of batch.students) {
		if (isFinished(run)) return;
		if (student.password !== null && student.passwordKey === null) {
			student.passwordKey = await derivePasswordKey(student.password, student.studentNumber);
		}
		run.preparedCount += 1;
	}
}

export async function continueImport(run: ImportRun): Promise<void> {
	for (let batch = run.pending[0]; batch; batch = run.pending[0]) {
		await prepareBatch(run, batch);
		if (isFinished(run)) return;
		run.enrolled.push(...(await sendBatch(run, batch)));
		run.pending.shift();
	}
}
