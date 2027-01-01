import { randomInt, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
	createSampleSection,
	saveSampleScheme,
	type SampleComponent,
	type SampleSection
} from './classroom.ts';

export type GradedStudent = { id: string; studentNumber: string; name: string };

export type GradedAssessment = { id: string; name: string };

export type GradedSection = {
	section: SampleSection;
	components: SampleComponent[];
	assessments: GradedAssessment[];
	students: GradedStudent[];
};

export type GroupAssessment = {
	assessment: GradedAssessment;
	assignmentId: string;
	groups: { id: string; name: string }[];
};

type NewAssessment = {
	component: string;
	name: string;
	hasRubric?: boolean;
	assignmentId?: string;
};

type SavedScores = {
	students: GradedStudent[];
	scores: Record<string, Record<string, number>>;
	groupScores: Record<string, Record<string, number>>;
};

const STUDENTS_PER_REQUEST = 10;
const LARGEST_NUMBER = 10 ** 8;
const NUMBER_DIGITS = 8;
const ORDER_DIGITS = 3;
const UNUSED_KEY = 'c'.repeat(64);
const DUE = '2090-01-05T23:59:59.999+07:00';

export async function callApi<T>(
	page: Page,
	method: string,
	path: string,
	data?: object
): Promise<T> {
	const { origin } = new URL(String(test.info().project.use.baseURL));
	const response = await page.request.fetch(`/api/${path}`, { method, data, headers: { origin } });
	expect(response.ok(), `${method} ${path}`).toBe(true);
	return (await response.json()) as T;
}

export function readScores(page: Page, sectionId: string): Promise<SavedScores> {
	return callApi(page, 'GET', `sections/${sectionId}/scores`);
}

export async function enrollStudents(page: Page, sectionId: string, count: number): Promise<void> {
	const prefix = String(randomInt(LARGEST_NUMBER)).padStart(NUMBER_DIGITS, '0');
	const students = Array.from({ length: count }, (_, index) => {
		const order = String(index + 1).padStart(ORDER_DIGITS, '0');
		const name = `Mahasiswa Contoh ${order}`;
		return { studentNumber: `8${prefix}${order}`, name, passwordKey: UNUSED_KEY };
	});
	const importId = randomUUID();
	for (let start = 0; start < count; start += STUDENTS_PER_REQUEST) {
		await callApi(page, 'POST', `sections/${sectionId}/enrollments`, {
			importId,
			batchNumber: start / STUDENTS_PER_REQUEST,
			students: students.slice(start, start + STUDENTS_PER_REQUEST)
		});
	}
}

export async function createAssessment(
	page: Page,
	{ section, components }: Pick<GradedSection, 'section' | 'components'>,
	{ component, name, hasRubric = false, assignmentId }: NewAssessment
): Promise<GradedAssessment> {
	const componentId = components.find((other) => other.name === component)?.id;
	const data = { componentId, name, hasRubric, assignmentId: assignmentId ?? null };
	const path = `sections/${section.id}/assessments`;
	return (await callApi<{ assessment: GradedAssessment }>(page, 'POST', path, data)).assessment;
}

export async function createGradedSection(
	page: Page,
	studentCount: number,
	wanted: NewAssessment[]
): Promise<GradedSection> {
	const section = await createSampleSection(page);
	const components = await saveSampleScheme(page, section.id);
	const assessments: GradedAssessment[] = [];
	for (const assessment of wanted) {
		assessments.push(await createAssessment(page, { section, components }, assessment));
	}
	await enrollStudents(page, section.id, studentCount);
	const { students } = await readScores(page, section.id);
	return { section, components, assessments, students };
}

export async function createGroupAssessment(
	page: Page,
	graded: GradedSection,
	wanted: NewAssessment,
	members: GradedStudent[][]
): Promise<GroupAssessment> {
	const base = `sections/${graded.section.id}/assignments`;
	const { assignment } = await callApi<{ assignment: { id: string } }>(page, 'POST', base, {
		title: wanted.name,
		instructions: '',
		kind: 'group',
		dueAt: DUE,
		attachmentFileIds: []
	});
	const groups: GroupAssessment['groups'] = [];
	for (const [index, students] of members.entries()) {
		const name = `Kelompok ${index + 1}`;
		const path = `${base}/${assignment.id}`;
		const made = await callApi<{ group: { id: string } }>(page, 'POST', `${path}/groups`, { name });
		groups.push({ id: made.group.id, name });
		for (const { id } of students) {
			await callApi(page, 'PUT', `${path}/group-memberships/${id}`, { groupId: made.group.id });
		}
	}
	const linked = { ...wanted, assignmentId: assignment.id };
	const assessment = await createAssessment(page, graded, linked);
	return { assessment, assignmentId: assignment.id, groups };
}

export async function createParallelSection(
	page: Page,
	sectionId: string,
	name: string
): Promise<string> {
	type Opened = Record<'program' | 'course' | 'term', { id: string }>;
	const opened = await callApi<{ section: Opened }>(page, 'GET', `sections/${sectionId}`);
	const { program, course, term } = opened.section;
	const data = { programId: program.id, courseId: course.id, termId: term.id, name };
	return (await callApi<{ section: { id: string } }>(page, 'POST', 'sections', data)).section.id;
}
