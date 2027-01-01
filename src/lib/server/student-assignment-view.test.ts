import { beforeEach, describe, expect, it } from 'vitest';
import {
	count,
	createAccount,
	createAssessment,
	createRecord,
	createSampleSection,
	enroll,
	send,
	type TestAccount
} from '../../../test/setup.ts';

const DUE = '2090-01-05T23:59:59.999+07:00';
const DUE_UTC = '2090-01-05T16:59:59.999Z';
const ASSESSMENT = 'proyek';
const FULL_WEIGHT = 10_000;
const SCORE = 8000;

let lecturer: TestAccount;
let student: TestAccount;
let sectionId: string;

const call = (method: string, path: string, body?: unknown, account = lecturer) =>
	send(method, `/api/sections/${sectionId}/${path}`, body, { cookie: account.cookie });
const read = async (path: string) => (await call('GET', path, undefined, student)).json();

async function saveScheme(): Promise<void> {
	const response = await call('PUT', 'grading-scheme', {
		revision: null,
		components: [{ id: null, name: 'Tugas', weight: FULL_WEIGHT }],
		rubricMinimums: [0, 2000, 4100, 6100, 8100],
		letterGrades: [{ name: 'E', minimum: 0 }]
	});
	const { scheme } = await response.json<{ scheme: { components: { id: string }[] } }>();
	await createAssessment(scheme.components[0]!.id, { id: ASSESSMENT });
}

async function createGradedAssignment(kind: string): Promise<string> {
	const sample = { title: 'Tugas', instructions: 'Tulis esai', kind, dueAt: DUE };
	const body = { ...sample, attachmentFileIds: [] };
	const id = await createRecord(`sections/${sectionId}/assignments`, body, lecturer);
	await call('PUT', `assessment-links/${id}`, { assessmentId: ASSESSMENT });
	const path = `assessments/${ASSESSMENT}/scores/${student.id}`;
	await call('PUT', path, { value: SCORE, groupId: null });
	await call('PATCH', `assessments/${ASSESSMENT}`, { isPublished: true });
	return id;
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount('90000000001', 'student');
	sectionId = await createSampleSection(lecturer);
	await enroll(sectionId, student.id);
	await saveScheme();
});

describe('a graded assignment as a student reads it', () => {
	it.each(['individual', 'group'])('shows nothing about scores of a %s one', async (kind) => {
		const id = await createGradedAssignment(kind);
		expect(await count('scores')).toBe(1);
		const summary = { id, title: 'Tugas', kind, dueAt: DUE_UTC, closedAt: null };

		expect(await read('assignments')).toStrictEqual({ assignments: [summary] });
		expect(await read(`assignments/${id}`)).toStrictEqual({
			assignment: { ...summary, instructions: 'Tulis esai', attachments: [] }
		});
	});
});
