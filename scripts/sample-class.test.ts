import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rowCounts } from './compare-row-counts.ts';
import { cleaningSqlOf, type SampleClass } from './sample-app.ts';
import { prepare, readSettings } from './sample-class.ts';

const ORIGIN = 'http://localhost:4430';
const PASSWORD = 'kata-sandi-contoh';
const ARGUMENTS = ['--username', 'dosen.ukur', '--origin'];

type Row = Record<string, unknown> & { id: string };
type Sent = Record<string, string> & {
	students: { studentNumber: string; passwordKey: string }[];
	components: { name: string }[];
};
type Handler = (sent: Sent, id: string, path: string) => unknown;

let folder = '';
let printed: string[] = [];

beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'sample-class-'));
	printed = [];
	vi.spyOn(console, 'log').mockImplementation((line: string) => void printed.push(line));
});

afterEach(() => rmSync(folder, { recursive: true }));

function fakeApp(isBroken: (request: string, count: number) => boolean = () => false) {
	const lists: Record<string, Row[]> = {};
	const listOf = (name: string) => (lists[name] ??= []);
	const keys = new Map<string, string>();
	const scores: Record<string, Record<string, number>> = {};
	const state = { openSessions: 0, groupScores: new Set<string>() };
	const add = (name: string, row: object) => {
		const added = { id: `${name}-${listOf(name).length}`, ...row };
		listOf(name).push(added);
		return added;
	};
	const schemeOf = () => {
		const components = listOf('components').map((component) => ({
			...component,
			assessments: listOf('assessments').filter((row) => row.componentId === component.id)
		}));
		return components.length > 0 ? { components } : null;
	};
	const groups = () =>
		listOf('groups').map((group) => ({
			...group,
			members: listOf('members').filter((member) => member.groupId === group.id)
		}));
	const signIn: Handler = ({ username, passwordKey }) => {
		if (keys.has(username!) && keys.get(username!) !== passwordKey) return 401;
		if (!keys.has(username!)) state.openSessions += 1;
		return new Response('', { headers: { 'set-cookie': `sesi=${username}` } });
	};
	const routes: [RegExp, Handler][] = [
		[/sign-in\/username$/, signIn],
		[/sign-out$/, () => void (state.openSessions -= 1)],
		[
			/password-changes$/,
			({ currentPasswordKey, passwordKey }) => {
				const [username] = [...keys].find(([, key]) => key === currentPasswordKey)!;
				keys.set(username, passwordKey!);
			}
		],
		[
			/POST .*\/enrollments$/,
			({ students }) => {
				for (const { studentNumber, passwordKey } of students) {
					if (listOf('students').some(({ id }) => id === studentNumber)) continue;
					add('students', { id: studentNumber });
					keys.set(studentNumber, passwordKey);
				}
				return { results: students.map(() => ({ outcome: 'created' })) };
			}
		],
		[
			/GET .*\/enrollments$/,
			() => ({ enrollments: listOf('students').map(({ id }) => ({ student: { id } })) })
		],
		[/GET .*\/grading-scheme$/, () => ({ scheme: schemeOf() })],
		[
			/PUT .*\/grading-scheme$/,
			({ components }) => {
				for (const { name } of components) add('components', { name });
				return { scheme: schemeOf() };
			}
		],
		[/POST .*\/assessments$/, (sent) => ({ assessment: add('assessments', sent) })],
		[
			/PATCH .*\/assessments\//,
			(_, id) => void (listOf('assessments').find((row) => row.id === id)!.isPublished = true)
		],
		[
			/assessment-links\//,
			({ assessmentId }, assignmentId) => {
				listOf('assessments').find((row) => row.id === assessmentId)!.assignmentId = assignmentId;
				return {};
			}
		],
		[/GET .*\/groups$/, () => ({ groups: groups() })],
		[/POST .*\/groups$/, (sent) => ({ group: { ...add('groups', sent), members: [] } })],
		[/group-memberships/, ({ groupId }, id) => add('members', { id, groupId })],
		[/group-scores/, (_, id) => void state.groupScores.add(id)],
		[/scores\/mine$/, () => 404],
		[/GET .*\/scores$/, () => ({ scheme: schemeOf(), students: listOf('students'), scores })],
		[
			/PUT .*\/scores\//,
			({ value }, studentId, path) => {
				(scores[path.split('/').at(-3)!] ??= {})[studentId] = Number(value);
				return {};
			}
		]
	];
	const catalog = (method: string, path: string, sent: Sent) => {
		const name = path.split('/').at(-1)!;
		if (method === 'GET') return { [name]: listOf(name) };
		return { [name]: add(name, { ...sent, course: { id: sent.courseId } }) };
	};
	let count = 0;
	vi.stubGlobal('fetch', (url: string, { method = 'GET', body }: RequestInit = {}) => {
		const { pathname } = new URL(url);
		const request = `${method} ${pathname}`;
		const sent = JSON.parse((body as string | undefined) ?? '{}') as Sent;
		if (isBroken(request, (count += 1))) {
			return Promise.resolve(Response.json({ error: { code: 'internal_error' } }, { status: 500 }));
		}
		const [, handler] = routes.find(([route]) => route.test(request)) ?? [];
		const id = pathname.split('/').at(-1)!;
		const answer = handler?.(sent, id, pathname) ?? undefined;
		if (answer instanceof Response) return Promise.resolve(answer);
		if (typeof answer === 'number') {
			const code = answer === 404 ? 'not_found' : 'invalid_credentials';
			return Promise.resolve(Response.json({ error: { code } }, { status: answer }));
		}
		const isSignOut = pathname.endsWith('sign-out') || pathname.endsWith('password-changes');
		if (isSignOut) return Promise.resolve(new Response(null, { status: 204 }));
		return Promise.resolve(Response.json(answer ?? catalog(method, pathname, sent)));
	});
	const totals = () => ({
		catalog: ['programs', 'courses', 'terms', 'sections', 'assignments'].map(
			(name) => listOf(name).length
		),
		students: listOf('students').length,
		published: listOf('assessments').filter((row) => row.isPublished).length,
		grouped: listOf('assessments').filter((row) => row.assignmentId).length,
		members: groups().map((group) => group.members.length),
		groupScores: state.groupScores.size,
		scores: Object.values(scores).reduce((sum, owners) => sum + Object.keys(owners).length, 0),
		openSessions: state.openSessions
	});
	return { totals };
}

const PREPARED = {
	catalog: [1, 1, 1, 1, 1],
	students: 100,
	published: 12,
	grouped: 1,
	members: Array(20).fill(5),
	groupScores: 20,
	scores: 1100,
	openSessions: 0
};

function settings() {
	return { ...readSettings([...ARGUMENTS, ORIGIN], { MEASURE_PASSWORD: PASSWORD }), folder };
}

const sampleFile = () => join(folder, 'sample-class.json');
const storedSample = () => JSON.parse(readFileSync(sampleFile(), 'utf8')) as SampleClass;

describe('preparing the Kelas', { timeout: 30_000 }, () => {
	it('makes 100 students, 12 published assessments and every score', async () => {
		const { totals } = fakeApp();

		await prepare(settings());

		expect(totals()).toEqual(PREPARED);
		const { studentIds, assessmentIds, student, seed, isTermOwn } = storedSample();
		expect([studentIds.length, assessmentIds.length, isTermOwn]).toEqual([100, 12, true]);
		expect(statSync(sampleFile()).mode & 0o777).toBe(0o600);
		const output = printed.join('\n');
		expect(output).toContain('this deployment has no address for the own scores');
		expect(output).toContain('none, every session was signed out');
		for (const secret of [PASSWORD, student.password, student.initialPassword, seed]) {
			expect(output).not.toContain(secret);
		}
		expect(readFileSync(join(folder, 'remove-sample-class.sql'), 'utf8')).toContain('from terms');
	});

	it.each<[string, RegExp, number]>([
		['an import batch', /POST .*enrollments/, 3],
		['a group membership', /group-memberships/, 7],
		['a personal score', /PUT .*\/assessments\/.*\/scores\//, 40]
	])('continues without doubles after %s failed', async (_case, route, nth) => {
		let seen = 0;
		const { totals } = fakeApp((request) => route.test(request) && (seen += 1) === nth);

		await expect(prepare(settings())).rejects.toThrow('answered HTTP 500 internal_error');
		expect(printed.join('\n')).toContain('Still to do:');
		expect(totals().openSessions).toBe(0);
		await prepare(settings());

		expect(totals()).toEqual(PREPARED);
	});

	it('stops at a signal, says what remains and signs out', async () => {
		const stop = new AbortController();
		const { totals } = fakeApp((_, count) => {
			if (count === 30) stop.abort(new Error('Stopped by SIGINT'));
			return false;
		});

		await expect(prepare(settings(), stop.signal)).rejects.toThrow('Stopped by SIGINT');

		expect(printed.join('\n')).toContain('personal scores; check of the Kelas.');
		expect(totals().openSessions).toBe(0);
	});

	it('says that a killed run left a session', async () => {
		fakeApp();
		await prepare(settings());
		writeFileSync(sampleFile(), JSON.stringify({ ...storedSample(), isSignedIn: true }));

		await prepare(settings());

		expect(printed.at(-1)).toContain('leave behind: 1 in table sessions');
	});
});

describe('the cleaning SQL', () => {
	const SEEDED_TABLES = 19;
	const MIGRATIONS = fileURLToPath(new URL('../drizzle/', import.meta.url));

	function seedOf(k: string, year: number): string {
		return `
			insert into users (id, name, email, username, role, created_at, updated_at) values ('student-${k}', '${k}', 'student-${k}', 'student-${k}', 'student', 0, 0);
			insert into accounts (id, account_id, provider_id, user_id, created_at, updated_at) values ('account-${k}', '${k}', 'c', 'student-${k}', 0, 0);
			insert into sessions (id, token, user_id, expires_at, created_at, updated_at) values ('session-${k}', '${k}', 'student-${k}', 0, 0, 0);
			insert into programs values ('program-${k}', '${k}', '${k}', 0, 0);
			insert into courses values ('course-${k}', 'program-${k}', '${k}', '${k}', 0, 0);
			insert into terms values ('term-${k}', ${year}, 'odd', 0, 0);
			insert into sections (id, lecturer_id, course_id, program_id, term_id, name, name_key, created_at, updated_at) values ('section-${k}', 'lecturer', 'course-${k}', 'program-${k}', 'term-${k}', '${k}', '${k}', 0, 0);
			insert into enrollments (id, section_id, student_id, status, created_at, updated_at) values ('enrollment-${k}', 'section-${k}', 'student-${k}', 'active', 0, 0);
			insert into student_import_batches (section_id, import_id, batch_number, claim_id, request_hash, outcomes, created_at) values ('section-${k}', '${k}', 0, '${k}', '${k}', '{}', 0);
			insert into grading_schemes (id, lecturer_id, course_id, program_id, term_id, revision, rubric_minimums, letter_grades, created_at, updated_at) values ('scheme-${k}', 'lecturer', 'course-${k}', 'program-${k}', 'term-${k}', 1, '[]', '[]', 0, 0);
			insert into grading_components (id, scheme_id, name, weight, position) values ('component-${k}', 'scheme-${k}', '${k}', 100, 0);
			insert into assessments (id, scheme_id, component_id, name, name_key, has_rubric, position, created_at, updated_at) values ('assessment-${k}', 'scheme-${k}', 'component-${k}', '${k}', '${k}', 1, 0, 0, 0);
			insert into assignments (id, section_id, title, instructions, kind, due_at, created_at, updated_at) values ('assignment-${k}', 'section-${k}', '${k}', '${k}', 'group', 0, 0, 0);
			insert into assessment_links (assessment_id, section_id, assignment_id) values ('assessment-${k}', 'section-${k}', 'assignment-${k}');
			insert into assignment_groups (id, assignment_id, name, name_key, created_at, updated_at) values ('group-${k}', 'assignment-${k}', '${k}', '${k}', 0, 0);
			insert into assignment_group_members (assignment_id, student_id, group_id) values ('assignment-${k}', 'student-${k}', 'group-${k}');
			insert into scores (assessment_id, section_id, student_id, value, updated_at) values ('assessment-${k}', 'section-${k}', 'student-${k}', 1, 0);
			insert into group_scores (assessment_id, section_id, group_id, value, updated_at) values ('assessment-${k}', 'section-${k}', 'group-${k}', 1, 0);
			insert into score_changes (id, assessment_id, section_id, student_id, cause, changed_by, changed_at) values ('change-${k}', 'assessment-${k}', 'section-${k}', 'student-${k}', 'typed', 'lecturer', 0);
		`;
	}

	const counts = (database: DatabaseSync) =>
		rowCounts((sql) =>
			database
				.prepare(sql)
				.all()
				.map((row) => Object.values(row))
		);

	it('removes the rows of the sample Kelas and no other', () => {
		const database = new DatabaseSync(':memory:');
		for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql'))) {
			database.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
		}
		database.exec(
			"insert into users (id, name, email, username, role, created_at, updated_at) values ('lecturer', 'a', 'a', 'a', 'lecturer', 0, 0)"
		);
		database.exec(seedOf('other', 2090));
		const before = counts(database);
		database.exec(seedOf('sample', 2098));
		const after = counts(database);
		const seeded = [...after].filter(([table, count]) => count !== before.get(table));
		expect(seeded).toHaveLength(SEEDED_TABLES);
		const sample = {
			sectionId: 'section-sample',
			courseId: 'course-sample',
			programId: 'program-sample',
			termId: 'term-sample',
			isTermOwn: true,
			studentIds: ['student-sample']
		} as SampleClass;

		database.exec(cleaningSqlOf(sample));

		expect(counts(database)).toEqual(before);
	});
});
