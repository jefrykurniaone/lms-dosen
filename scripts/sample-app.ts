import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { derivePasswordKey } from '../src/lib/password-key.ts';
import { guardedFetch, JSON_TYPE, messageOf, signIn, UsageError } from './measure-cpu.ts';

export const SAMPLE_STUDENTS = 100;
export const SAMPLE_ASSESSMENTS = 12;
export const TEST_WORKER = 'lms-dosen-uji';
export const SAMPLE_FILE = fileURLToPath(
	new URL('../.scratch/sample-class/sample-class.json', import.meta.url)
);
export const NO_OWN_SCORES =
	'GET .../scores/mine answered 404: this deployment has no address for the own scores of a student';

const TEST_HOST = new RegExp(`^${TEST_WORKER}\\.[a-z0-9-]+\\.workers\\.dev$`);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const ERROR_CODE = /^[a-z_]{1,60}$/;
const SAFE_ID = /^[\w-]+$/;
const NO_CONTENT = 204;
const NOT_FOUND = 404;
const SESSION_DAYS = 7;

export type SampleClass = {
	origin: string;
	username: string;
	tag: string;
	seed: string;
	importId: string;
	student: { studentNumber: string; initialPassword: string; password: string };
	isSignedIn?: boolean;
	sessionsLeft?: number;
	isTermOwn?: boolean;
	programId?: string;
	courseId?: string;
	termId?: string;
	sectionId?: string;
	assignmentId?: string;
	componentIds: string[];
	assessmentIds: string[];
	groupIds: string[];
	studentIds: string[];
};

export type Assessment = { id: string; name: string; assignmentId: string | null };
export type Component = { id: string; assessments: Assessment[] };
export type Table = {
	scheme: { components: Component[] } | null;
	students: { id: string }[];
	scores: Record<string, Record<string, number>>;
};
export type Api = <Answer = unknown>(
	method: string,
	path: string,
	body?: unknown
) => Promise<Answer>;
export type Run = { api: Api; sample: SampleClass; save: () => void };

type OwnScores = { scores: { components: { assessments: unknown[] }[] } | null };
type Failure = { error?: { code?: unknown } };
type Deletion = [table: string, condition: string, ids: (string | undefined)[]];

export class Refusal extends Error {
	readonly status: number;
	readonly code: string;

	constructor(what: string, status: number, code: string) {
		super(`${what} answered HTTP ${status} ${code}`.trim());
		this.status = status;
		this.code = code;
	}
}

export function testOriginOf(value: string | undefined, isLocalAllowed = false): string {
	if (!value || !URL.canParse(value)) throw new UsageError('--origin must be an address');
	const { protocol, hostname, origin } = new URL(value);
	const isTest = protocol === 'https:' && TEST_HOST.test(hostname);
	if (isTest || (isLocalAllowed && LOCAL_HOSTS.has(hostname))) return origin;
	throw new UsageError(
		`--origin must be the test address https://${TEST_WORKER}.<subdomain>.workers.dev: production and every other address are refused`
	);
}

async function codeOf(response: Response): Promise<string> {
	try {
		const { error } = await response.json<Failure>();
		const code = typeof error?.code === 'string' ? error.code : '';
		return ERROR_CODE.test(code) ? code : '';
	} catch {
		return '';
	}
}

async function answerOf<Answer>(what: string, response: Response): Promise<Answer> {
	try {
		return await response.json<Answer>();
	} catch {
		throw new Error(`${what} answered with no JSON`);
	}
}

function apiOf(origin: string, cookie: string): Api {
	return async <Answer>(method: string, path: string, body?: unknown) => {
		const what = `${method} ${path}`;
		const headers = { cookie, origin, 'content-type': JSON_TYPE };
		const sent = body === undefined ? undefined : JSON.stringify(body);
		const response = await guardedFetch(`${origin}${path}`, { method, headers, body: sent });
		if (!response.ok) throw new Refusal(what, response.status, await codeOf(response));
		if (response.status === NO_CONTENT) return undefined as Answer;
		return answerOf<Answer>(what, response);
	};
}

export async function apiSignedIn(origin: string, username: string, password: string) {
	const passwordKey = await derivePasswordKey(password, username);
	const cookie = await signIn({ origin, username }, passwordKey);
	return cookie ? apiOf(origin, cookie) : null;
}

export async function requireApi(origin: string, username: string, password: string, who: string) {
	const api = await apiSignedIn(origin, username, password);
	if (!api) throw new Error(`The sign-in of ${who} was refused`);
	return api;
}

export async function endSession(api: Api): Promise<boolean> {
	try {
		await api('POST', '/api/auth/sign-out');
		return true;
	} catch (error) {
		console.log(`The sign-out failed: ${messageOf(error)}`);
		return false;
	}
}

export function lecturerRowsNote(left: number): string {
	const rows = "Rows the lecturer's sign-ins leave behind";
	if (left === 0) return `${rows}: none, every session was signed out.`;
	return `${rows}: ${left} in table sessions. The cleaning SQL does not remove them; they expire after ${SESSION_DAYS} days.`;
}

export function readSample(path: string): SampleClass {
	try {
		return JSON.parse(readFileSync(path, 'utf8')) as SampleClass;
	} catch (error) {
		const reason = error instanceof SyntaxError ? 'it is not JSON' : messageOf(error);
		throw new Error(`Cannot read ${path}: ${reason}`, { cause: error });
	}
}

export async function idOf<Row extends { id: string }>(
	api: Api,
	path: string,
	isSame: (row: Row) => boolean,
	body: object
): Promise<string> {
	const [listed = []] = Object.values(await api<Record<string, Row[]>>('GET', path));
	const found = listed.find(isSame);
	if (found) return found.id;
	const [created] = Object.values(await api<Record<string, Row>>('POST', path, body));
	return String(created?.id);
}

export function assessmentsOf(scheme: Table['scheme']): Assessment[] {
	return scheme?.components.flatMap((component) => component.assessments) ?? [];
}

export function readTable(api: Api, sectionId: string): Promise<Table> {
	return api<Table>('GET', `/api/sections/${sectionId}/scores`);
}

export function isCompleteTable({ students, scheme }: Table): boolean {
	const assessments = assessmentsOf(scheme).length;
	return students.length === SAMPLE_STUDENTS && assessments === SAMPLE_ASSESSMENTS;
}

export async function assertTable(api: Api, sectionId: string): Promise<Table> {
	const table = await readTable(api, sectionId);
	if (isCompleteTable(table)) return table;
	throw new Error(
		`The Kelas has ${table.students.length} students and ${assessmentsOf(table.scheme).length} assessments, not ${SAMPLE_STUDENTS} and ${SAMPLE_ASSESSMENTS}`
	);
}

export async function countOwnAssessments(api: Api, sectionId: string): Promise<number | null> {
	try {
		const { scores } = await api<OwnScores>('GET', `/api/sections/${sectionId}/scores/mine`);
		return scores?.components.flatMap((component) => component.assessments).length ?? 0;
	} catch (error) {
		const isAbsent = error instanceof Refusal && error.status === NOT_FOUND;
		if (isAbsent && error.code === 'not_found') return null;
		throw error;
	}
}

function quoted(id: string): string {
	if (SAFE_ID.test(id)) return `'${id}'`;
	throw new Error('An id of the file has a character no id has');
}

function deletionOf([table, condition, ids]: Deletion): string[] {
	const known = ids.filter((id) => id !== undefined);
	if (known.length === 0) return [];
	return [`delete from ${table} where ${condition.replace('?', known.map(quoted).join(', '))};`];
}

export function cleaningSqlOf(sample: SampleClass): string {
	const { sectionId, courseId, programId, termId, isTermOwn, studentIds } = sample;
	const ofSection = 'section_id in (?)';
	const ofScheme = 'scheme_id in (select id from grading_schemes where course_id in (?))';
	const ofAssignment = 'assignment_id in (select id from assignments where section_id in (?))';
	const deletions: Deletion[] = [
		['score_changes', ofSection, [sectionId]],
		['scores', ofSection, [sectionId]],
		['group_scores', ofSection, [sectionId]],
		['assessment_links', ofSection, [sectionId]],
		['assessments', ofScheme, [courseId]],
		['grading_components', ofScheme, [courseId]],
		['grading_schemes', 'course_id in (?)', [courseId]],
		['assignment_group_members', ofAssignment, [sectionId]],
		['assignment_groups', ofAssignment, [sectionId]],
		['assignments', ofSection, [sectionId]],
		['student_import_batches', ofSection, [sectionId]],
		['enrollments', ofSection, [sectionId]],
		['sessions', 'user_id in (?)', studentIds],
		['accounts', 'user_id in (?)', studentIds],
		['users', 'id in (?)', studentIds],
		['sections', 'id in (?)', [sectionId]],
		['courses', 'id in (?)', [courseId]],
		['programs', 'id in (?)', [programId]],
		['terms', 'id in (?)', [isTermOwn ? termId : undefined]]
	];
	return `${deletions.flatMap(deletionOf).join('\n')}\n`;
}
