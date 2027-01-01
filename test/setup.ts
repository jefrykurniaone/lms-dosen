import { applyD1Migrations, reset } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { beforeAll, beforeEach, vi } from 'vitest';
import { storedPasswordHash } from '#lib/server/auth.ts';
import type { EnrollmentStatus, UserRole } from '#lib/server/db/schema.ts';
import {
	hashSetupToken,
	internalEmail,
	issueSetupLinkStatements,
	newSetupToken
} from '#lib/server/setup-links.ts';

export type TestAccount = { id: string; cookie: string };
export type SampleFile = {
	name?: string;
	content?: string | Uint8Array<ArrayBuffer> | ReadableStream;
};
export type Row = Record<string, string | number | null>;

export const ORIGIN = 'https://lms.example';
export const SAMPLE_USERNAME = 'dosen.contoh';
export const SAMPLE_NAME = 'Dosen Contoh';
export const SAMPLE_KEY = 'a'.repeat(64);
export const OTHER_KEY = 'b'.repeat(64);
export const SAMPLE_PDF = '%PDF-1.7 isi contoh';

const TABLES = [
	'users',
	'accounts',
	'sessions',
	'setup_links',
	'verifications',
	'programs',
	'courses',
	'terms',
	'sections',
	'enrollments',
	'student_import_batches',
	'files',
	'file_upload_counts',
	'materials',
	'assignments',
	'assignment_attachments',
	'assignment_groups',
	'assignment_group_members',
	'submissions',
	'submission_items',
	'grading_schemes',
	'grading_components',
	'assessments',
	'assessment_links',
	'scores',
	'group_scores',
	'score_changes'
];

beforeAll(async () => {
	await exports.default!.fetch(`${ORIGIN}/api/health`);
});

beforeEach(async () => {
	await reset();
	await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

export function send(
	method: string,
	path: string,
	body?: unknown,
	headers: Record<string, string> = {}
): Promise<Response> {
	return exports.default!.fetch(`${ORIGIN}${path}`, {
		method,
		headers: { 'content-type': 'application/json', ...headers },
		body: body === undefined ? undefined : JSON.stringify(body),
		redirect: 'manual'
	});
}

export function signIn(passwordKey: string, username = SAMPLE_USERNAME): Promise<Response> {
	return send('POST', '/api/auth/sign-in/username', { username, passwordKey });
}

export async function issueLink(username = SAMPLE_USERNAME, now = new Date()): Promise<string> {
	const token = newSetupToken();
	const statements = issueSetupLinkStatements({
		userId: crypto.randomUUID(),
		linkId: crypto.randomUUID(),
		username,
		name: SAMPLE_NAME,
		tokenHash: await hashSetupToken(token),
		now
	});
	await env.DB.batch(statements.map(({ sql, params }) => env.DB.prepare(sql).bind(...params)));
	return token;
}

export async function createLecturer(passwordKey = SAMPLE_KEY): Promise<void> {
	const token = await issueLink();
	await send('POST', '/api/setup-link-redemptions', {
		token,
		username: SAMPLE_USERNAME,
		passwordKey
	});
}

export async function createAccount(username: string, role: UserRole): Promise<TestAccount> {
	const id = crypto.randomUUID();
	await env.DB.batch([
		env.DB.prepare(
			'insert into users (id, name, email, username, role, created_at, updated_at) values (?, ?, ?, ?, ?, 0, 0)'
		).bind(id, `Nama ${username}`, internalEmail(id), username, role),
		env.DB.prepare(
			`insert into accounts (id, account_id, provider_id, user_id, password, created_at, updated_at) values (?, ?, 'credential', ?, ?, 0, 0)`
		).bind(crypto.randomUUID(), id, id, await storedPasswordHash(SAMPLE_KEY))
	]);
	const cookies = (await signIn(SAMPLE_KEY, username)).headers.getSetCookie();
	return { id, cookie: cookies.map((cookie) => cookie.split(';')[0]).join('; ') };
}

export async function enroll(
	sectionId: string,
	studentId: string,
	status: EnrollmentStatus = 'active'
): Promise<void> {
	await env.DB.prepare(
		'insert into enrollments (id, section_id, student_id, status, created_at, updated_at) values (?, ?, ?, ?, 0, 0)'
	)
		.bind(crypto.randomUUID(), sectionId, studentId, status)
		.run();
}

export async function createRecord(
	collection: string,
	body: unknown,
	{ cookie }: TestAccount
): Promise<string> {
	const response = await send('POST', `/api/${collection}`, body, { cookie });
	const [record] = Object.values(await response.json<Record<string, { id: string }>>());
	return String(record?.id);
}

async function sampleTerm(lecturer: TestAccount): Promise<string> {
	const existing = await env.DB.prepare('select id from terms').first<string>('id');
	return existing ?? createRecord('terms', { startYear: 2026, parity: 'odd' }, lecturer);
}

export async function createSampleSection(lecturer: TestAccount, name = '1A'): Promise<string> {
	const suffix = crypto.randomUUID();
	const programId = await createRecord('programs', { name: `Arkeologi ${suffix}` }, lecturer);
	const courseId = await createRecord(
		'courses',
		{ name: `Logika ${suffix}`, programId: null },
		lecturer
	);
	const termId = await sampleTerm(lecturer);
	return createRecord('sections', { courseId, programId, termId, name }, lecturer);
}

export async function createParallelSection(
	lecturer: TestAccount,
	sectionId: string,
	change: { name?: string; courseId?: string; programId?: string; termId?: string } = {}
): Promise<string> {
	const identity = await env.DB.prepare(
		'select course_id as courseId, program_id as programId, term_id as termId from sections where id = ?'
	)
		.bind(sectionId)
		.first();
	return createRecord('sections', { ...identity, name: '1B', ...change }, lecturer);
}

export async function insertRow(table: string, row: Row): Promise<void> {
	const columns = Object.keys(row);
	const places = columns.map(() => '?').join(', ');
	await env.DB.prepare(`insert into ${table} (${columns.join(', ')}) values (${places})`)
		.bind(...Object.values(row))
		.run();
}

export async function createAssessment(componentId: string, change: Row = {}): Promise<string> {
	const id = crypto.randomUUID();
	const component = env.DB.prepare('select scheme_id from grading_components where id = ?');
	await insertRow('assessments', {
		id,
		scheme_id: await component.bind(componentId).first<string>('scheme_id'),
		component_id: componentId,
		name: 'Esai',
		name_key: id,
		has_rubric: 1,
		position: await count('assessments'),
		created_at: 0,
		updated_at: 0,
		...change
	});
	return id;
}

export async function createFileRow(uploader: TestAccount, change: Row = {}): Promise<string> {
	const id = crypto.randomUUID();
	await insertRow('files', {
		id,
		name: 'contoh.pdf',
		format: 'pdf',
		size_bytes: SAMPLE_PDF.length,
		state: 'stored',
		uploaded_by: uploader.id,
		created_at: Date.now(),
		...change
	});
	return id;
}

export function uploadFile(
	{ cookie }: TestAccount,
	sectionId: string,
	{ name = 'contoh.pdf', content = SAMPLE_PDF }: SampleFile = {}
): Promise<Response> {
	const query = new URLSearchParams({ name }).toString();
	return exports.default!.fetch(`${ORIGIN}/api/sections/${sectionId}/files?${query}`, {
		method: 'POST',
		headers: { cookie, origin: ORIGIN, 'content-type': 'application/octet-stream' },
		body: content
	});
}

export async function createSampleFile(
	uploader: TestAccount,
	sectionId: string,
	sample?: SampleFile
): Promise<string> {
	const { file } = await (
		await uploadFile(uploader, sectionId, sample)
	).json<{ file: { id: string } }>();
	return file.id;
}

export async function count(table: string): Promise<number | null> {
	return env.DB.prepare(`select count(*) as total from ${table}`).first('total');
}

export function beforeNextBatch(step: () => Promise<unknown>): void {
	const batch = env.DB.batch.bind(env.DB);
	vi.spyOn(env.DB, 'batch').mockImplementationOnce(async (statements) => {
		await step();
		return batch(statements);
	});
}

export function holdBatches(untilWaiting: number): void {
	const batch = env.DB.batch.bind(env.DB);
	const all = Promise.withResolvers<void>();
	const spy = vi.spyOn(env.DB, 'batch');
	let waiting = 0;
	for (let call = 0; call < untilWaiting; call += 1) {
		spy.mockImplementationOnce(async (statements) => {
			waiting += 1;
			if (waiting === untilWaiting) all.resolve();
			await all.promise;
			return batch(statements);
		});
	}
}

export async function everyStoredValue(): Promise<string> {
	const rows = await Promise.all(
		TABLES.map((table) => env.DB.prepare(`select * from ${table}`).all())
	);
	return JSON.stringify(rows.map(({ results }) => results));
}
