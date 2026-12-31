import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SchemeComponent, SchemeInput, SchemeView } from '#lib/server/grading-schemes.ts';
import {
	beforeNextBatch,
	count,
	createAccount,
	createAssessment,
	createParallelSection,
	createRecord,
	createSampleSection,
	enroll,
	holdBatches,
	insertRow,
	send,
	type TestAccount
} from '../../../test/setup.ts';

type Component = SchemeInput['components'][number];

const RUBRIC = { rubricMinimums: [0, 2000, 4100, 6100, 8100] };
const LETTERS = {
	letterGrades: [
		{ name: 'A', minimum: 8000 },
		{ name: 'E', minimum: 0 }
	]
};
const TWO = [
	{ id: null, name: 'Tugas', weight: 4000 },
	{ id: null, name: 'UAS', weight: 6000 }
];
const CHANGED = [409, 'grading_scheme_changed', []];

let lecturer: TestAccount;
let sectionA: string;
let sectionB: string;

const path = (sectionId: string) => `/api/sections/${sectionId}/grading-scheme`;

async function read(sectionId = sectionA, { cookie } = lecturer): Promise<SchemeView> {
	return (await send('GET', path(sectionId), undefined, { cookie })).json();
}

function put(components: unknown, revision: number | null = null, sectionId = sectionA) {
	const body = { revision, components, ...RUBRIC, ...LETTERS };
	return send('PUT', path(sectionId), body, { cookie: lecturer.cookie });
}

async function outcomeOf(response: Response) {
	const { error } = await response.json<{ error?: { code: string; fields: unknown[] } }>();
	return error ? [response.status, error.code, error.fields] : [response.status];
}

async function saved(components: Component[] = TWO) {
	const { scheme } = await (await put(components)).json<SchemeView>();
	return { revision: scheme!.revision, components: scheme!.components };
}

const asSent = ({ id, name, weight }: SchemeComponent): Component => ({ id, name, weight });

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionA = await createSampleSection(lecturer, '1A');
	sectionB = await createParallelSection(lecturer, sectionA);
});

afterEach(() => vi.restoreAllMocks());

describe('parallel sections', () => {
	it('share one scheme, and each section sees its own linked assignment', async () => {
		const parallelSections = [
			{ id: sectionA, name: '1A' },
			{ id: sectionB, name: '1B' }
		];
		expect(await read(sectionB)).toEqual({ scheme: null, parallelSections });

		const { components } = await saved();
		const first = await createAssessment(components[1]!.id, { name: 'UAS', published_at: 5 });
		const second = await createAssessment(components[1]!.id, { name: 'Susulan' });
		const body = { title: 'Esai', instructions: '', kind: 'individual', attachmentFileIds: [] };
		const dueAt = '2030-01-01T00:00:00.000Z';
		const collection = `sections/${sectionB}/assignments`;
		const assignmentId = await createRecord(collection, { ...body, dueAt }, lecturer);
		await insertRow('assessment_links', {
			assessment_id: first,
			section_id: sectionB,
			assignment_id: assignmentId
		});

		const uas = { id: first, name: 'UAS', hasRubric: true, publishedAt: new Date(5).toISOString() };
		const late = { id: second, name: 'Susulan', hasRubric: true, publishedAt: null };
		const schemeWith = (linked: string | null) => ({
			revision: expect.any(Number) as number,
			components: [
				{ ...components[0], name: 'Tugas', weight: 4000, assessments: [] },
				{
					...components[1],
					name: 'UAS',
					weight: 6000,
					assessments: [
						{ ...uas, assignmentId: linked },
						{ ...late, assignmentId: null }
					]
				}
			],
			...RUBRIC,
			...LETTERS
		});
		expect(await read(sectionA)).toEqual({ scheme: schemeWith(null), parallelSections });
		expect(await read(sectionB)).toEqual({ scheme: schemeWith(assignmentId), parallelSections });
	});

	it('are not those of another program, term, course or lecturer', async () => {
		await saved();
		const programId = await createRecord('programs', { name: 'Astronomi' }, lecturer);
		const courseId = await createRecord('courses', { name: 'Etika', programId: null }, lecturer);
		const termId = await createRecord('terms', { startYear: 2027, parity: 'odd' }, lecturer);
		const other = await createAccount('dosen.dua', 'lecturer');

		for (const change of [{ programId }, { courseId }, { termId }]) {
			const id = await createParallelSection(lecturer, sectionA, { name: '1C', ...change });
			expect(await read(id)).toEqual({ scheme: null, parallelSections: [{ id, name: '1C' }] });
		}
		const id = await createParallelSection(other, sectionA, { name: '1C' });
		expect(await read(id, other)).toEqual({ scheme: null, parallelSections: [{ id, name: '1C' }] });
		expect((await read()).parallelSections).toHaveLength(2);
	});
});

describe('PUT /api/sections/{sectionId}/grading-scheme', () => {
	it('adds, renames, reorders and removes components', async () => {
		const { revision, components } = await saved();
		const uas = { ...asSent(components[1]!), name: 'Ujian akhir', weight: 7000 };

		const response = await put(
			[uas, { id: null, name: ' Kuis ', weight: 3000 }],
			revision,
			sectionB
		);

		const view = await response.json<SchemeView>();
		expect(view.scheme?.components).toEqual([
			{ ...uas, assessments: [] },
			{ id: expect.any(String) as string, name: 'Kuis', weight: 3000, assessments: [] }
		]);
		expect(view.scheme?.revision).not.toBe(revision);
		expect(await read()).toEqual(view);
		expect(await count('grading_schemes')).toBe(1);
	});

	it('swaps the names of two components and keeps their assessments', async () => {
		const { revision, components } = await saved();
		const [first, second] = components.map(asSent) as [Component, Component];
		const assessmentId = await createAssessment(components[0]!.id);

		const swapped = [
			{ ...first, name: second.name },
			{ ...second, name: first.name }
		];
		expect((await put(swapped, revision)).status).toBe(200);

		const after = (await read()).scheme!.components;
		expect(after.map(asSent)).toEqual(swapped);
		expect(after.map(({ assessments }) => assessments.map(({ id }) => id))).toEqual([
			[assessmentId],
			[]
		]);
	});

	it.each([
		['99.99%', 5999, 'components', 'not_full'],
		['100.01%', 6001, 'components', 'not_full'],
		['no weight', 0, 'components.1.weight', 'out_of_range']
	])('refuses %s and keeps the old scheme', async (_name, weight, field, code) => {
		const { revision, components } = await saved();
		const before = await read();
		const [first, second] = components.map(asSent) as [Component, Component];
		const response = await put([first, { ...second, weight }], revision);
		expect(await outcomeOf(response)).toEqual([422, 'validation_failed', [{ field, code }]]);
		expect(await read()).toEqual(before);
	});

	it.each([
		[undefined, 'required'],
		['1', 'invalid'],
		[1.5, 'invalid']
	])('refuses the revision %j', async (revision, code) => {
		const body = { revision, components: TWO, ...RUBRIC, ...LETTERS };
		const response = await send('PUT', path(sectionA), body, { cookie: lecturer.cookie });
		const fields = [{ field: 'revision', code }];
		expect(await outcomeOf(response)).toEqual([422, 'validation_failed', fields]);
	});

	it('refuses a component that is not in the scheme of the section', async () => {
		const { components } = await saved();
		const elsewhere = await createSampleSection(lecturer);
		const stolen = components.map(asSent);
		const fields = [0, 1].map((index) => ({
			field: `components.${index}.id`,
			code: 'unavailable'
		}));
		const before = await read();

		const response = await put(stolen, null, elsewhere);

		expect(await outcomeOf(response)).toEqual([422, 'validation_failed', fields]);
		expect(await read()).toEqual(before);
		expect((await read(elsewhere)).scheme).toBeNull();
	});

	it('refuses a revision that is no longer the stored one', async () => {
		const { revision, components } = await saved();
		const sent = components.map(asSent);
		await put(sent, revision);
		const before = await read();
		for (const seen of [revision, null]) {
			expect(await outcomeOf(await put(sent, seen))).toEqual(CHANGED);
		}
		expect(await read()).toEqual(before);
	});
});

describe('simultaneous changes', () => {
	const NAMES = ['Kuis', 'Praktikum'];

	it.each([
		['the same revision', true],
		['no scheme yet', false]
	])('from two parallel sections with %s keep exactly one whole', async (_name, isReplacing) => {
		const { revision } = isReplacing ? await saved() : { revision: null };
		holdBatches(2);

		const responses = await Promise.all(
			[sectionA, sectionB].map((id, index) =>
				put([{ id: null, name: NAMES[index], weight: 10_000 }], revision, id)
			)
		);

		const winner = responses.findIndex(({ ok }) => ok);
		const outcomes = await Promise.all(responses.map(outcomeOf));
		expect(outcomes.toSorted()).toEqual([[200], CHANGED]);
		const { scheme } = await read();
		expect(scheme?.components.map(({ name }) => name)).toEqual([NAMES[winner]]);
		expect(await count('grading_schemes')).toBe(1);
		expect(await count('grading_components')).toBe(1);
	});

	it('refuse to drop a component that is filled before the write', async () => {
		const { revision, components } = await saved();
		const [dropped] = components;
		const fields = [{ field: `components.${dropped!.id}`, code: 'in_use' }];
		const drop = () => put([{ id: null, name: 'UAS', weight: 10_000 }], revision);
		beforeNextBatch(() => createAssessment(dropped!.id));

		expect(await outcomeOf(await drop())).toEqual([409, 'component_in_use', fields]);

		const { scheme } = await read();
		expect(scheme).toMatchObject({ revision, components: components.map(asSent), ...RUBRIC });
		expect(await outcomeOf(await drop())).toEqual([409, 'component_in_use', fields]);
		expect((await read()).scheme).toEqual(scheme);
	});

	it('drop a component that is emptied before the write', async () => {
		const { revision, components } = await saved();
		await createAssessment(components[0]!.id);
		beforeNextBatch(() => env.DB.prepare('delete from assessments').run());
		const response = await put([{ id: null, name: 'UAS', weight: 10_000 }], revision);
		expect(await outcomeOf(response)).toEqual([200]);
		expect(await count('grading_components')).toBe(1);
	});
});

describe('access', () => {
	it('is for the lecturer of the section only', async () => {
		const student = await createAccount('90000000001', 'student');
		const other = await createAccount('dosen.dua', 'lecturer');
		await enroll(sectionA, student.id);
		const body = { revision: null, components: TWO, ...RUBRIC, ...LETTERS };
		for (const [method, sent] of [['GET'], ['PUT', body]] as const) {
			const statusFor = async (headers: Record<string, string>) =>
				(await send(method, path(sectionA), sent, headers)).status;
			expect(await statusFor({})).toBe(401);
			expect(await statusFor({ cookie: student.cookie })).toBe(403);
			expect(await statusFor({ cookie: other.cookie })).toBe(404);
		}
		const headers = { cookie: lecturer.cookie, origin: 'https://other.example' };
		expect((await send('PUT', path(sectionA), body, headers)).status).toBe(403);
		expect(await count('grading_schemes')).toBe(0);
	});
});
