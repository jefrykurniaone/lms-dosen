import { defaultScheme } from '../src/lib/scoring/default-scheme.ts';
import {
	assessmentsOf,
	idOf,
	readTable,
	SAMPLE_STUDENTS,
	type Component,
	type Run
} from './sample-app.ts';

export const GROUP_COUNT = 20;

const PROGRESS_EVERY = 100;
const DUE_IN_MS = 30 * 24 * 60 * 60 * 1000;
const LOWEST_SAMPLE_SCORE = 5000;
const LOWEST_GROUP_SCORE = 6000;
const SCORE_POINT = 100;
const SCORE_SPREAD = 50;
const ROW_STRIDE = 7;
const COLUMN_STRIDE = 13;
const ASSIGNMENT_TITLE = 'Tugas kelompok contoh';
const GROUP_ASSESSMENT = 'Tugas kelompok';
const COMPONENT_NAMES = {
	assignments: 'Tugas',
	quizzes: 'Kuis',
	participation: 'Keaktifan',
	midterm: 'UTS',
	finalExam: 'UAS'
};
const ASSESSMENT_NAMES = [
	['Tugas 1', 'Tugas 2', GROUP_ASSESSMENT],
	['Kuis 1', 'Kuis 2', 'Kuis 3'],
	['Keaktifan 1', 'Keaktifan 2'],
	['UTS teori', 'UTS praktik'],
	['UAS teori', 'UAS praktik']
];

type Group = { id: string; name: string; members: { id: string }[] };
type SchemeAnswer = { scheme: { components: Component[] } | null };
type GroupTarget = { path: string; scorePath: string };

async function savedComponents({ api, sample }: Run): Promise<Component[]> {
	const path = `/api/sections/${sample.sectionId}/grading-scheme`;
	const { scheme } = await api<SchemeAnswer>('GET', path);
	if (scheme) return scheme.components;
	const proposal = { revision: null, ...defaultScheme(COMPONENT_NAMES) };
	const saved = await api<SchemeAnswer>('PUT', path, proposal);
	return saved.scheme?.components ?? [];
}

async function publishedAssessment(run: Run, component: Component, name: string): Promise<string> {
	const { api, sample } = run;
	const path = `/api/sections/${sample.sectionId}/assessments`;
	let id = component.assessments.find((assessment) => assessment.name === name)?.id;
	if (!id) {
		const input = { componentId: component.id, name, hasRubric: true, assignmentId: null };
		id = (await api<{ assessment: { id: string } }>('POST', path, input)).assessment.id;
	}
	await api('PATCH', `${path}/${id}`, { isPublished: true });
	return id;
}

export async function createAssessments(run: Run): Promise<void> {
	const components = await savedComponents(run);
	run.sample.componentIds = components.map(({ id }) => id);
	const ids: string[] = [];
	for (const [index, component] of components.entries()) {
		for (const name of ASSESSMENT_NAMES[index] ?? []) {
			ids.push(await publishedAssessment(run, component, name));
		}
	}
	run.sample.assessmentIds = ids;
	run.save();
}

async function linkGroupAssignment(run: Run): Promise<GroupTarget> {
	const { api, sample, save } = run;
	const base = `/api/sections/${sample.sectionId}`;
	const isSampleAssignment = (row: { id: string; title: string }) => row.title === ASSIGNMENT_TITLE;
	sample.assignmentId = await idOf(api, `${base}/assignments`, isSampleAssignment, {
		title: ASSIGNMENT_TITLE,
		instructions: 'Tugas contoh untuk ukur CPU.',
		kind: 'group',
		dueAt: new Date(Date.now() + DUE_IN_MS).toISOString(),
		attachmentFileIds: []
	});
	save();
	const assessments = assessmentsOf((await readTable(api, String(sample.sectionId))).scheme);
	const assessmentId = String(assessments.find(({ name }) => name === GROUP_ASSESSMENT)?.id);
	await api('PUT', `${base}/assessment-links/${sample.assignmentId}`, { assessmentId });
	return {
		path: `${base}/assignments/${sample.assignmentId}`,
		scorePath: `${base}/assessments/${assessmentId}/group-scores`
	};
}

async function fillGroup({ api, sample }: Run, path: string, group: Group, index: number) {
	const size = SAMPLE_STUDENTS / GROUP_COUNT;
	for (const studentId of sample.studentIds.slice(index * size, (index + 1) * size)) {
		if (group.members.some(({ id }) => id === studentId)) continue;
		await api('PUT', `${path}/group-memberships/${studentId}`, { groupId: group.id });
	}
}

export async function createGroupAssignment(run: Run): Promise<void> {
	const { api, sample, save } = run;
	const { path, scorePath } = await linkGroupAssignment(run);
	const { groups } = await api<{ groups: Group[] }>('GET', `${path}/groups`);
	const ids: string[] = [];
	for (let index = 0; index < GROUP_COUNT; index += 1) {
		const name = `Kelompok ${index + 1}`;
		const group =
			groups.find((known) => known.name === name) ??
			(await api<{ group: Group }>('POST', `${path}/groups`, { name })).group;
		ids.push(group.id);
		await fillGroup(run, path, group, index);
		const value = LOWEST_GROUP_SCORE + index * SCORE_POINT;
		await api('PUT', `${scorePath}/${group.id}`, { value });
	}
	sample.groupIds = ids;
	save();
}

async function missingScores({ api, sample }: Run) {
	const table = await readTable(api, String(sample.sectionId));
	const personal = assessmentsOf(table.scheme).filter(({ assignmentId }) => !assignmentId);
	const base = `/api/sections/${sample.sectionId}/assessments`;
	return personal.flatMap(({ id }, column) =>
		table.students.flatMap((student, row) => {
			if (table.scores[id]?.[student.id] !== undefined) return [];
			const step = (row * ROW_STRIDE + column * COLUMN_STRIDE) % SCORE_SPREAD;
			const value = LOWEST_SAMPLE_SCORE + step * SCORE_POINT;
			return [{ path: `${base}/${id}/scores/${student.id}`, value }];
		})
	);
}

export async function typeScores(run: Run): Promise<void> {
	const missing = await missingScores(run);
	for (const [index, { path, value }] of missing.entries()) {
		if (index % PROGRESS_EVERY === 0) {
			console.log(`personal scores: ${index} of ${missing.length} typed in this run`);
		}
		await run.api('PUT', path, { value, groupId: null });
	}
}
