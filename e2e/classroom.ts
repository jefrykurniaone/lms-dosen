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

export type SampleStudent = { studentNumber: string; name: string };

const TARGET: LinkTarget = { kind: 'local', persistTo: '.cloudflare/state-e2e' };
const LECTURER_PASSWORD = 'Kopi-Tubruk-2026';
const STUDENT_PASSWORD = 'Awal-Sekali-2026';
const SAMPLE_TERM = { startYear: 2090, parity: 'odd' };
const SAMPLE_SECTION_NAME = '1A';
const SUFFIX_LENGTH = 8;
const STUDENT_NUMBER_DIGITS = 11;
const CONFLICT = 409;
const COURSEWORK_TABLES = [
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
