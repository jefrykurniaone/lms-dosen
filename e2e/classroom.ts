import { execFileSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { cfArguments, issueLecturerLink, type LinkTarget } from '../scripts/lecturer-link.ts';
import { derivePasswordKey } from '../src/lib/password-key.ts';

export type SampleSection = {
	id: string;
	course: string;
	program: string;
	name: string;
	label: string;
};

export type SampleComponent = { id: string; name: string; weight: number };

export type SampleStudent = { studentNumber: string; name: string };

const TARGET: LinkTarget = { kind: 'local', persistTo: '.cloudflare/state-e2e' };
const LECTURER_PASSWORD = 'Kopi-Tubruk-2026';
const STUDENT_PASSWORD = 'Awal-Sekali-2026';
const SAMPLE_TERM = { startYear: 2090, parity: 'odd' };
const SAMPLE_SECTION_NAME = '1A';
const SUFFIX_LENGTH = 8;
const STUDENT_NUMBER_DIGITS = 11;
const CONFLICT = 409;
const SAMPLE_SCHEME = {
	revision: null,
	components: [
		{ id: null, name: 'Tugas', weight: 2500 },
		{ id: null, name: 'Kuis', weight: 1500 },
		{ id: null, name: 'Keaktifan', weight: 1000 },
		{ id: null, name: 'UTS', weight: 2000 },
		{ id: null, name: 'UAS', weight: 3000 }
	],
	rubricMinimums: [0, 2000, 4100, 6100, 8100],
	letterGrades: [
		{ name: 'A', minimum: 8000 },
		{ name: 'B', minimum: 7000 },
		{ name: 'C', minimum: 6000 },
		{ name: 'D', minimum: 5000 },
		{ name: 'E', minimum: 0 }
	]
};
const COURSEWORK_TABLES = [
	'score_changes',
	'scores',
	'group_scores',
	'assessment_links',
	'assessments',
	'grading_components',
	'grading_schemes',
	'submission_items',
	'submissions',
	'assignment_group_members',
	'assignment_groups',
	'assignment_attachments',
	'assignments',
	'materials',
	'file_upload_counts',
	'files'
];

function runSql(statements: { sql: string; params: string[] }[]): void {
	execFileSync('node_modules/.bin/cf', cfArguments(TARGET, statements), { stdio: 'pipe' });
}

export function clearCoursework(): void {
	runSql(COURSEWORK_TABLES.map((table) => ({ sql: `delete from ${table}`, params: [] })));
}

function originOf(): string {
	return new URL(String(test.info().project.use.baseURL)).origin;
}

function send(page: Page, path: string, data: object) {
	return page.request.post(`/api/${path}`, { data, headers: { origin: originOf() } });
}

async function post(page: Page, path: string, data: object) {
	const response = await send(page, path, data);
	expect(response.ok(), `POST ${path}`).toBe(true);
	return response;
}

async function create(page: Page, path: string, data: object): Promise<string> {
	const response = await post(page, path, data);
	const [record] = Object.values((await response.json()) as Record<string, { id: string }>);
	return String(record?.id);
}

async function sampleTermId(page: Page): Promise<string> {
	const response = await send(page, 'terms', SAMPLE_TERM);
	if (response.status() !== CONFLICT) {
		return ((await response.json()) as { term: { id: string } }).term.id;
	}
	const listed = await page.request.get('/api/terms');
	const { terms } = (await listed.json()) as { terms: ({ id: string } & typeof SAMPLE_TERM)[] };
	const term = terms.find(
		({ startYear, parity }) => startYear === SAMPLE_TERM.startYear && parity === SAMPLE_TERM.parity
	);
	return String(term?.id);
}

async function signInByApi(page: Page, username: string, password: string) {
	await page.context().clearCookies();
	const passwordKey = await derivePasswordKey(password, username);
	await post(page, 'auth/sign-in/username', { username, passwordKey });
}

export async function signInAsNewLecturer(page: Page): Promise<void> {
	const username = `dosen.${randomUUID().slice(0, SUFFIX_LENGTH)}`;
	const account = { target: TARGET, username, name: 'Dosen Contoh', origin: originOf() };
	const { hash } = new URL(await issueLecturerLink(account));
	const token = new URLSearchParams(hash.slice(1)).get('token');
	const passwordKey = await derivePasswordKey(LECTURER_PASSWORD, username);
	await post(page, 'setup-link-redemptions', { token, username, passwordKey });
	await signInByApi(page, username, LECTURER_PASSWORD);
}

export async function createSampleSection(page: Page): Promise<SampleSection> {
	const suffix = randomUUID().slice(0, SUFFIX_LENGTH);
	const course = `Logika ${suffix}`;
	const program = `Arkeologi ${suffix}`;
	const name = SAMPLE_SECTION_NAME;
	const programId = await create(page, 'programs', { name: program });
	const courseId = await create(page, 'courses', { name: course, programId: null });
	const termId = await sampleTermId(page);
	const id = await create(page, 'sections', { programId, courseId, termId, name });
	return { id, course, program, name, label: `${course}, ${program} ${name}` };
}

export async function saveSampleScheme(page: Page, sectionId: string): Promise<SampleComponent[]> {
	const path = `/api/sections/${sectionId}/grading-scheme`;
	const headers = { origin: originOf() };
	const response = await page.request.put(path, { data: SAMPLE_SCHEME, headers });
	expect(response.ok(), `PUT ${path}`).toBe(true);
	const { scheme } = (await response.json()) as { scheme: { components: SampleComponent[] } };
	return scheme.components.map(({ id, name, weight }) => ({ id, name, weight }));
}

export async function addSampleStudent(page: Page, sectionId: string): Promise<SampleStudent> {
	const digits = String(randomInt(10 ** STUDENT_NUMBER_DIGITS));
	const studentNumber = `9${digits.padStart(STUDENT_NUMBER_DIGITS, '0')}`;
	const name = `Mahasiswa Contoh ${studentNumber}`;
	const passwordKey = await derivePasswordKey(STUDENT_PASSWORD, studentNumber);
	const students = [{ studentNumber, name, passwordKey }];
	const batch = { importId: randomUUID(), batchNumber: 0, students };
	await post(page, `sections/${sectionId}/enrollments`, batch);
	const sql = 'update users set must_change_password = 0 where username = ?';
	runSql([{ sql, params: [studentNumber] }]);
	return { studentNumber, name };
}

export async function signInAsStudent(page: Page, student: SampleStudent): Promise<void> {
	await signInByApi(page, student.studentNumber, STUDENT_PASSWORD);
}
