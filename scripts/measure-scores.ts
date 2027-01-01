import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { HIGHEST_SCORE } from '../src/lib/scoring/scheme-rules.ts';
import { gateOf, NO_VERDICT, PASS, type Verdict } from './cpu-verdict.ts';
import { FILE_REQUESTS, fileReportOf, judgeFiles, type FileSent } from './file-cpu-verdict.ts';
import {
	messageOf,
	MINUTE_MS,
	readAccess,
	readAnalytics,
	readTarget,
	sendInOwnWindow,
	UsageError,
	waitForAnalytics,
	WINDOW_MARGIN_MS
} from './measure-cpu.ts';
import {
	assertTable,
	assessmentsOf,
	countOwnAssessments,
	endSession,
	isCompleteTable,
	lecturerRowsNote,
	NO_OWN_SCORES,
	readSample,
	readTable,
	requireApi,
	SAMPLE_ASSESSMENTS,
	SAMPLE_FILE,
	SAMPLE_STUDENTS,
	TEST_WORKER,
	testOriginOf,
	type Api,
	type SampleClass,
	type Table
} from './sample-app.ts';

const SCORE_STEP = 7;
const TIMEOUT_ERRORS = new Set([
	'TimeoutError',
	'ConnectTimeoutError',
	'HeadersTimeoutError',
	'BodyTimeoutError'
]);
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const USAGE = `Measures the CPU time of the three score addresses on the deployed test Worker.
  MEASURE_PASSWORD=... CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \\
    node scripts/measure-scores.ts --origin https://${TEST_WORKER}.<subdomain>.workers.dev \\
    --worker ${TEST_WORKER} --username <lecturer username>
  --file <path>  The file that sample-class.ts wrote, .scratch/sample-class/sample-class.json when left out`;

type Operation = { name: string; request: () => Promise<boolean> };
type Settings = ReturnType<typeof readSettings>;

function assertSampleSize({ sectionId, studentIds, assessmentIds }: SampleClass): void {
	const students = studentIds?.length ?? 0;
	const assessments = assessmentIds?.length ?? 0;
	if (sectionId && students === SAMPLE_STUDENTS && assessments === SAMPLE_ASSESSMENTS) return;
	throw new Error(
		`The file lists ${students} students and ${assessments} assessments, not ${SAMPLE_STUDENTS} and ${SAMPLE_ASSESSMENTS}: finish sample-class.ts first`
	);
}

function saveOperation(api: Api, sectionId: string, table: Table): Operation {
	const assessment = assessmentsOf(table.scheme).find(({ assignmentId }) => !assignmentId);
	const studentId = table.students[0]?.id ?? '';
	const assessmentId = assessment?.id ?? '';
	const start = table.scores[assessmentId]?.[studentId] ?? 0;
	const path = `/api/sections/${sectionId}/assessments/${assessmentId}/scores/${studentId}`;
	let sent = 0;
	const request = async () => {
		sent += 1;
		const value = (start + sent * SCORE_STEP) % (HIGHEST_SCORE + 1);
		const body = { value, groupId: null };
		const { score } = await api<{ score: { value: number } }>('PUT', path, body);
		return score.value === value;
	};
	return { name: 'save one score', request };
}

async function operationsOf(
	lecturer: Api,
	{ origin }: Settings,
	{ sectionId = '', student }: SampleClass
): Promise<Operation[]> {
	const table = await assertTable(lecturer, sectionId);
	const { studentNumber, password } = student;
	const own = await requireApi(origin, studentNumber, password, 'the sample student');
	const seen = await countOwnAssessments(own, sectionId);
	if (seen === null) throw new Error(NO_OWN_SCORES);
	if (seen !== SAMPLE_ASSESSMENTS) {
		throw new Error(`The student sees ${seen} assessments, not ${SAMPLE_ASSESSMENTS}`);
	}
	const openTable = async () => isCompleteTable(await readTable(lecturer, sectionId));
	const openOwn = async () => (await countOwnAssessments(own, sectionId)) === SAMPLE_ASSESSMENTS;
	return [
		{ name: 'open the score table', request: openTable },
		saveOperation(lecturer, sectionId, table),
		{ name: 'open own scores', request: openOwn }
	];
}

function isTimeout(error: unknown): boolean {
	if (!(error instanceof Error)) return false;
	return TIMEOUT_ERRORS.has(error.name) || isTimeout(error.cause);
}

async function measuredWindow(previousEnd: number, operation: Operation): Promise<FileSent> {
	const { name, request } = operation;
	let timedOut = 0;
	const send = () =>
		request().catch((error: unknown) => {
			if (isTimeout(error)) timedOut += 1;
			throw error;
		});
	const result = await sendInOwnWindow(previousEnd, FILE_REQUESTS, { name, send });
	const span = `${result.start.toISOString()} to ${result.end.toISOString()}`;
	console.log(`${name}: ${result.answered} of ${result.sent} answered, window ${span}`);
	return { ...result, timedOut };
}

async function judgeAll(settings: Settings, results: FileSent[]): Promise<boolean> {
	const verdicts: Verdict[] = [];
	for (const result of results) {
		const judgement = judgeFiles(result, await waitForAnalytics(settings, result));
		console.log(fileReportOf(result, judgement));
		verdicts.push(judgement.verdict);
	}
	const gate = gateOf(verdicts);
	console.log(`Score CPU gate: ${gate}`);
	return gate === PASS;
}

async function signOutAfter(lecturer: Api, lastEnd: number, sample: SampleClass): Promise<void> {
	await sleep(Math.max(0, lastEnd + WINDOW_MARGIN_MS - Date.now()));
	const isSignedOut = await endSession(lecturer);
	const before = (sample.sessionsLeft ?? 0) + Number(sample.isSignedIn ?? false);
	console.log(lecturerRowsNote(before + Number(!isSignedOut)));
}

export async function measureScores(
	settings: Settings,
	onSession: (api: Api) => void = () => undefined
): Promise<boolean> {
	const sample = readSample(settings.file);
	assertSampleSize(sample);
	await readAnalytics(settings, new Date(Date.now() - MINUTE_MS), new Date());
	const { origin, username, password } = settings;
	const lecturer = await requireApi(origin, username, password, 'the lecturer');
	onSession(lecturer);
	console.log('Signed in as the lecturer: killing this run leaves one row in table sessions.');
	const results: FileSent[] = [];
	try {
		for (const operation of await operationsOf(lecturer, settings, sample)) {
			const previousEnd = results.at(-1)?.end.getTime() ?? Date.now();
			results.push(await measuredWindow(previousEnd, operation));
		}
		return await judgeAll(settings, results);
	} finally {
		await signOutAfter(lecturer, results.at(-1)?.end.getTime() ?? 0, sample);
	}
}

function readArguments(argv: string[]) {
	try {
		return parseArgs({
			args: argv,
			options: {
				origin: { type: 'string' },
				worker: { type: 'string' },
				username: { type: 'string' },
				file: { type: 'string', default: SAMPLE_FILE }
			}
		}).values;
	} catch (error) {
		throw new UsageError('Unknown or incomplete argument', { cause: error });
	}
}

export function readSettings(argv: string[], env: NodeJS.ProcessEnv) {
	const values = readArguments(argv);
	testOriginOf(values.origin);
	const target = readTarget(values);
	if (values.worker !== TEST_WORKER) throw new UsageError(`--worker must be ${TEST_WORKER}`);
	return { ...target, ...readAccess(values.worker, env), file: values.file };
}

if (import.meta.main) {
	const sessions: Api[] = [];
	for (const signal of STOP_SIGNALS) {
		process.once(signal, () => {
			console.error(`Stopped by ${signal}. Score CPU gate: ${NO_VERDICT}`);
			void Promise.all(sessions.map(endSession)).finally(() => process.exit(1));
		});
	}
	try {
		const settings = readSettings(process.argv.slice(2), process.env);
		const hasPassed = await measureScores(settings, (api) => sessions.push(api));
		process.exitCode = hasPassed ? 0 : 1;
	} catch (error) {
		const message = messageOf(error);
		const isUsage = error instanceof UsageError;
		console.error(isUsage ? `${message}\n\n${USAGE}` : `${message}\nScore CPU gate: ${NO_VERDICT}`);
		process.exitCode = 1;
	}
}
