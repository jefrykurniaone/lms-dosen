import { createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { generatePassword } from '../src/lib/generated-password.ts';
import { derivePasswordKey } from '../src/lib/password-key.ts';
import { STUDENTS_PER_BATCH } from '../src/lib/student-import/send-batches.ts';
import { isValidUsername, normalizeUsername } from '../src/lib/username.ts';
import { messageOf, UsageError } from './measure-cpu.ts';
import {
	apiSignedIn,
	assertTable,
	cleaningSqlOf,
	countOwnAssessments,
	endSession,
	idOf,
	lecturerRowsNote,
	NO_OWN_SCORES,
	readSample,
	requireApi,
	SAMPLE_ASSESSMENTS,
	SAMPLE_FILE,
	SAMPLE_STUDENTS,
	testOriginOf,
	type Api,
	type Run,
	type SampleClass
} from './sample-app.ts';
import {
	createAssessments,
	createGroupAssignment,
	GROUP_COUNT,
	typeScores
} from './sample-grading.ts';

export const SQL_FILE = 'remove-sample-class.sql';

const TAG_DIGITS = 6;
const INDEX_DIGITS = 3;
const SEED_BYTES = 32;
const PRIVATE_FILE = 0o600;
const SAMPLE_TERM = { startYear: 2098, parity: 'odd' };
const SECTION_NAME = 'UKUR';
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const USAGE = `Prepares one invented Kelas for the CPU measurement, through the API of the app only.
  MEASURE_PASSWORD=... node scripts/sample-class.ts --origin <test address> --username <lecturer username>
Run it again to continue after a break. It writes ${basename(SAMPLE_FILE)} and ${SQL_FILE}
into .scratch/sample-class/, which Git ignores, and runs no SQL.`;

type Settings = ReturnType<typeof readSettings>;
type Named = { id: string; name: string };
type Term = typeof SAMPLE_TERM & { id: string };

function writePrivate(path: string, text: string): void {
	writeFileSync(`${path}.tmp`, text, { mode: PRIVATE_FILE });
	renameSync(`${path}.tmp`, path);
}

function studentNumberOf(tag: string, index: number): string {
	return `999${tag}${String(index + 1).padStart(INDEX_DIGITS, '0')}`;
}

function newSample(origin: string, username: string): SampleClass {
	const tag = String(randomInt(10 ** TAG_DIGITS)).padStart(TAG_DIGITS, '0');
	const studentNumber = studentNumberOf(tag, 0);
	const passwords = { initialPassword: generatePassword(), password: generatePassword() };
	return {
		origin,
		username,
		tag,
		seed: randomBytes(SEED_BYTES).toString('hex'),
		importId: randomUUID(),
		student: { studentNumber, ...passwords },
		componentIds: [],
		assessmentIds: [],
		groupIds: [],
		studentIds: []
	};
}

function openSample({ folder, origin, username }: Settings): SampleClass {
	const path = join(folder, basename(SAMPLE_FILE));
	if (!existsSync(path)) return newSample(origin, username);
	const sample = readSample(path);
	if (sample.origin === origin && sample.username === username) return sample;
	throw new Error(
		`${path} belongs to another address or account: clean up with its SQL file, then remove it`
	);
}

async function createTerm({ api, sample, save }: Run): Promise<void> {
	const path = '/api/terms';
	const isSampleTerm = (row: Term) =>
		row.startYear === SAMPLE_TERM.startYear && row.parity === SAMPLE_TERM.parity;
	const { terms } = await api<{ terms: Term[] }>('GET', path);
	sample.isTermOwn ??= !terms.some(isSampleTerm);
	save();
	sample.termId = await idOf(api, path, isSampleTerm, SAMPLE_TERM);
	save();
}

async function createCatalog(run: Run): Promise<void> {
	const { api, sample, save } = run;
	const program = `Arkeologi Contoh ${sample.tag}`;
	const course = `Logika Contoh ${sample.tag}`;
	const isProgram = (row: Named) => row.name === program;
	sample.programId = await idOf(api, '/api/programs', isProgram, { name: program });
	save();
	const { programId } = sample;
	const isCourse = (row: Named) => row.name === course;
	sample.courseId = await idOf(api, '/api/courses', isCourse, { name: course, programId });
	save();
	await createTerm(run);
	const { courseId, termId } = sample;
	const isSection = (row: { id: string; course: Named }) => row.course.id === courseId;
	const section = { programId, courseId, termId, name: SECTION_NAME };
	sample.sectionId = await idOf(api, '/api/sections', isSection, section);
	save();
}

async function passwordKeyOf(sample: SampleClass, studentNumber: string): Promise<string> {
	const { student, seed } = sample;
	if (studentNumber === student.studentNumber) {
		return derivePasswordKey(student.initialPassword, studentNumber);
	}
	return createHmac('sha256', seed).update(studentNumber).digest('hex');
}

function batchOf(sample: SampleClass, batchNumber: number) {
	const students = Array.from({ length: STUDENTS_PER_BATCH }, async (_, offset) => {
		const index = batchNumber * STUDENTS_PER_BATCH + offset;
		const studentNumber = studentNumberOf(sample.tag, index);
		const name = `Mahasiswa Contoh ${index + 1}`;
		return { studentNumber, name, passwordKey: await passwordKeyOf(sample, studentNumber) };
	});
	return Promise.all(students);
}

async function enrollStudents({ api, sample, save }: Run): Promise<void> {
	const path = `/api/sections/${sample.sectionId}/enrollments`;
	const { importId } = sample;
	for (let batchNumber = 0; batchNumber < SAMPLE_STUDENTS / STUDENTS_PER_BATCH; batchNumber += 1) {
		const students = await batchOf(sample, batchNumber);
		const batch = { importId, batchNumber, students };
		const { results } = await api<{ results: { outcome: string }[] }>('POST', path, batch);
		if (results.some(({ outcome }) => outcome !== 'created')) {
			throw new Error(`Batch ${batchNumber} did not create new accounts only`);
		}
		const listed = await api<{ enrollments: { student: { id: string } }[] }>('GET', path);
		sample.studentIds = listed.enrollments.map(({ student }) => student.id);
		save();
	}
}

async function activateStudent({ sample }: Run): Promise<void> {
	const { studentNumber, initialPassword, password } = sample.student;
	const first = await apiSignedIn(sample.origin, studentNumber, initialPassword);
	if (first) {
		const currentPasswordKey = await derivePasswordKey(initialPassword, studentNumber);
		const passwordKey = await derivePasswordKey(password, studentNumber);
		await first('POST', '/api/password-changes', { currentPasswordKey, passwordKey });
		return;
	}
	if (await apiSignedIn(sample.origin, studentNumber, password)) return;
	throw new Error('The sample student signs in with neither password of the file');
}

async function checkKelas({ api, sample }: Run): Promise<void> {
	const sectionId = String(sample.sectionId);
	await assertTable(api, sectionId);
	const { studentNumber, password } = sample.student;
	const own = await requireApi(sample.origin, studentNumber, password, 'the sample student');
	const seen = await countOwnAssessments(own, sectionId);
	if (seen === null) console.log(`${NO_OWN_SCORES}, so it was not checked`);
	else if (seen !== SAMPLE_ASSESSMENTS) {
		throw new Error(`The student sees ${seen} assessments, not ${SAMPLE_ASSESSMENTS}`);
	}
}

const STEPS: [string, (run: Run) => Promise<void>][] = [
	['program, course, term and Kelas', createCatalog],
	[`${SAMPLE_STUDENTS} students`, enrollStudents],
	['a password of its own for one student', activateStudent],
	[`grading scheme and ${SAMPLE_ASSESSMENTS} published assessments`, createAssessments],
	[`group assignment, ${GROUP_COUNT} groups and their scores`, createGroupAssignment],
	['personal scores', typeScores],
	['check of the Kelas', checkKelas]
];

async function runSteps(run: Run, stop: AbortSignal): Promise<void> {
	let done = 0;
	try {
		for (const [name, step] of STEPS) {
			stop.throwIfAborted();
			await step(run);
			done += 1;
			console.log(`done: ${name}`);
		}
	} catch (error) {
		const remaining = STEPS.slice(done).map(([name]) => name);
		console.log(`Not finished. Still to do: ${remaining.join('; ')}.`);
		console.log('Run the same command again to continue, and clean up after it finished.');
		throw error;
	}
}

async function signedInRun(
	settings: Settings,
	sample: SampleClass,
	save: () => void,
	stop: AbortSignal
): Promise<void> {
	const { origin, username, password } = settings;
	const lecturer = await requireApi(origin, username, password, 'the lecturer');
	sample.isSignedIn = true;
	save();
	const api: Api = <Answer>(method: string, path: string, body?: unknown) => {
		stop.throwIfAborted();
		return lecturer<Answer>(method, path, body);
	};
	try {
		await runSteps({ api, sample, save }, stop);
	} finally {
		sample.isSignedIn = !(await endSession(lecturer));
		save();
		console.log(lecturerRowsNote((sample.sessionsLeft ?? 0) + Number(sample.isSignedIn)));
	}
}

export async function prepare(
	settings: Settings,
	stop: AbortSignal = new AbortController().signal
): Promise<void> {
	const sample = openSample(settings);
	const save = () => {
		writePrivate(join(settings.folder, basename(SAMPLE_FILE)), JSON.stringify(sample, null, '\t'));
		writePrivate(join(settings.folder, SQL_FILE), cleaningSqlOf(sample));
	};
	sample.sessionsLeft = (sample.sessionsLeft ?? 0) + Number(sample.isSignedIn ?? false);
	sample.isSignedIn = false;
	mkdirSync(settings.folder, { recursive: true });
	save();
	console.log(`Ids and cleaning SQL are kept in ${settings.folder}`);
	await signedInRun(settings, sample, save, stop);
}

function readArguments(argv: string[]) {
	try {
		return parseArgs({
			args: argv,
			options: { origin: { type: 'string' }, username: { type: 'string' } }
		}).values;
	} catch (error) {
		throw new UsageError('Unknown or incomplete argument', { cause: error });
	}
}

export function readSettings(argv: string[], env: NodeJS.ProcessEnv) {
	const values = readArguments(argv);
	const origin = testOriginOf(values.origin, true);
	const username = normalizeUsername(values.username ?? '');
	if (!isValidUsername(username)) throw new UsageError('--username needs a valid username');
	const password = env.MEASURE_PASSWORD;
	if (!password) throw new UsageError('MEASURE_PASSWORD is required');
	return { origin, username, password, folder: dirname(SAMPLE_FILE) };
}

if (import.meta.main) {
	const stop = new AbortController();
	for (const signal of STOP_SIGNALS) {
		process.once(signal, () => stop.abort(new Error(`Stopped by ${signal}`)));
	}
	try {
		await prepare(readSettings(process.argv.slice(2), process.env), stop.signal);
	} catch (error) {
		const message = messageOf(error);
		console.error(error instanceof UsageError ? `${message}\n\n${USAGE}` : message);
		process.exitCode = 1;
	}
}
