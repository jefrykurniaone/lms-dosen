import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssessmentView } from '#lib/server/assessments.ts';
import type { SchemeView } from '#lib/server/grading-schemes.ts';
import {
	beforeNextBatch,
	count,
	createAccount,
	createParallelSection,
	createRecord,
	createSampleSection,
	enroll,
	send,
	type TestAccount
} from '../../../test/setup.ts';

const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const STORED = 'component_id as componentId, name, has_rubric, published_at';

let lecturer: TestAccount;
let sectionA: string;
let sectionB: string;
let tugas: string;
let uas: string;

const path = (sectionId: string, rest = '') => `/api/sections/${sectionId}/assessments${rest}`;

function post(body: unknown, sectionId = sectionA, { cookie } = lecturer) {
	return send('POST', path(sectionId), body, { cookie });
}

function patch(id: string, body: unknown, sectionId = sectionA, { cookie } = lecturer) {
	return send('PATCH', path(sectionId, `/${id}`), body, { cookie });
}

const input = (change: object = {}) => ({
	componentId: tugas,
	name: 'Esai',
	hasRubric: true,
	assignmentId: null,
	...change
});

async function assessmentOf(response: Response): Promise<AssessmentView> {
	return (await response.json<{ assessment: AssessmentView }>()).assessment;
}

async function outcomeOf(response: Response) {
	const { error } = await response.json<{ error?: { code: string; fields: unknown[] } }>();
	return error ? [response.status, error.code, error.fields] : [response.status];
}

async function saveScheme(sectionId: string): Promise<string[]> {
	const body = {
		revision: null,
		components: [
			{ id: null, name: 'Tugas', weight: 4000 },
			{ id: null, name: 'UAS', weight: 6000 }
		],
		rubricMinimums: [0, 2000, 4100, 6100, 8100],
		letterGrades: [{ name: 'E', minimum: 0 }]
	};
	const url = `/api/sections/${sectionId}/grading-scheme`;
	const response = await send('PUT', url, body, { cookie: lecturer.cookie });
	const { scheme } = await response.json<SchemeView>();
	return scheme!.components.map(({ id }) => id);
}

async function listed(sectionId: string) {
	const url = `/api/sections/${sectionId}/grading-scheme`;
	const response = await send('GET', url, undefined, { cookie: lecturer.cookie });
	const { scheme } = await response.json<SchemeView>();
	return scheme!.components.map(({ assessments }) =>
		assessments.map(({ name, assignmentId }) => [name, assignmentId])
	);
}

function assignment(sectionId: string): Promise<string> {
	const body = { title: 'Esai', instructions: '', kind: 'individual', attachmentFileIds: [] };
	const dueAt = '2030-01-01T00:00:00.000Z';
	return createRecord(`sections/${sectionId}/assignments`, { ...body, dueAt }, lecturer);
}

async function otherScheme() {
	const sectionId = await createSampleSection(lecturer, '9Z');
	const [componentId] = await saveScheme(sectionId);
	return { sectionId, componentId: componentId! };
}

function stored(id: string) {
	return env.DB.prepare(`select ${STORED} from assessments where id = ?`).bind(id).first();
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionA = await createSampleSection(lecturer, '1A');
	sectionB = await createParallelSection(lecturer, sectionA);
	[tugas = '', uas = ''] = await saveScheme(sectionA);
});

afterEach(() => vi.restoreAllMocks());

describe('a new assessment', () => {
	it('made in one section shows in the parallel one, without its assignment link', async () => {
		const inA = await assignment(sectionA);
		const inB = await assignment(sectionB);

		const response = await post(input({ name: '  Esai  ', assignmentId: inA }));
		expect(response.status).toBe(201);
		const made = await assessmentOf(response);
		expect(made).toEqual({
			id: made.id,
			componentId: tugas,
			name: 'Esai',
			hasRubric: true,
			publishedAt: null,
			assignmentId: inA
		});
		expect(await listed(sectionA)).toEqual([[['Esai', inA]], []]);
		expect(await listed(sectionB)).toEqual([[['Esai', null]], []]);

		const url = `/api/sections/${sectionB}/assessment-links/${inB}`;
		const linked = await send('PUT', url, { assessmentId: made.id }, { cookie: lecturer.cookie });
		expect(linked.status).toBe(200);
		expect(await listed(sectionA)).toEqual([[['Esai', inA]], []]);
		expect(await listed(sectionB)).toEqual([[['Esai', inB]], []]);
	});

	it('goes last and starts without a link', async () => {
		await post(input({ name: 'Kuis 2', componentId: uas }));
		await post(input({ name: 'Kuis 1', hasRubric: false }), sectionB);
		await post(input({ name: 'Kuis 3' }));

		const kuis = [
			['Kuis 1', null],
			['Kuis 3', null]
		];
		expect(await listed(sectionA)).toEqual([kuis, [['Kuis 2', null]]]);
		const { results } = await env.DB.prepare('select position from assessments').all();
		expect(results.map(({ position }) => position).sort()).toEqual([0, 1, 2]);
	});

	it('has a name no other assessment of the scheme has, whatever the case', async () => {
		const inA = await assignment(sectionA);
		await post(input({ name: 'Kuis 1' }));
		const taken = [409, 'already_exists', [{ field: 'name', code: 'taken' }]];

		expect(await outcomeOf(await post(input({ name: 'kuis  1' }), sectionB))).toEqual(taken);
		const linking = input({ name: 'KUIS 1', assignmentId: inA });
		expect(await outcomeOf(await post(linking))).toEqual(taken);
		expect(await count('assessments')).toBe(1);
		expect(await count('assessment_links')).toBe(0);

		const other = await otherScheme();
		const same = input({ name: 'Kuis 1', componentId: other.componentId });
		expect((await post(same, other.sectionId)).status).toBe(201);
	});

	it('is refused for a component or an assignment of elsewhere, writing nothing', async () => {
		const other = await otherScheme();
		const inB = await assignment(sectionB);
		const bare = await createSampleSection(lecturer, '2A');
		expect((await post(input(), bare)).status).toBe(422);
		const unavailable = (field: string) => [
			422,
			'validation_failed',
			[{ field, code: 'unavailable' }]
		];

		for (const componentId of [other.componentId, MISSING_ID]) {
			expect(await outcomeOf(await post(input({ componentId })))).toEqual(
				unavailable('componentId')
			);
		}
		for (const assignmentId of [inB, MISSING_ID]) {
			expect(await outcomeOf(await post(input({ assignmentId })))).toEqual(
				unavailable('assignmentId')
			);
		}
		expect(await count('assessments')).toBe(0);
		expect(await count('assessment_links')).toBe(0);

		const inA = await assignment(sectionA);
		await post(input({ assignmentId: inA }));
		const second = input({ name: 'Kuis', assignmentId: inA });
		expect(await outcomeOf(await post(second))).toEqual([409, 'assessment_linked', []]);
		expect(await count('assessments')).toBe(1);
		expect(await count('assessment_links')).toBe(1);
	});

	it('writes nothing when its component is deleted before the write', async () => {
		const inA = await assignment(sectionA);
		beforeNextBatch(() =>
			env.DB.prepare('delete from grading_components where id = ?').bind(uas).run()
		);

		const response = await post(input({ componentId: uas, assignmentId: inA }));

		expect(response.status).toBe(422);
		expect(await count('assessments')).toBe(0);
		expect(await count('assessment_links')).toBe(0);
	});

	it('names each field that is missing or of the wrong type', async () => {
		const fields = (code: string) =>
			['name', 'componentId', 'hasRubric', 'assignmentId'].map((field) => ({ field, code }));

		expect(await outcomeOf(await post({}))).toEqual([422, 'validation_failed', fields('required')]);
		const wrong = { name: 'a'.repeat(101), componentId: '', hasRubric: 'ya', assignmentId: 1 };
		expect(await outcomeOf(await post(wrong))).toEqual([
			422,
			'validation_failed',
			[{ field: 'name', code: 'too_long' }, ...fields('invalid').slice(1)]
		]);
		expect(await count('assessments')).toBe(0);
	});
});

describe('a changed assessment', () => {
	let id: string;

	beforeEach(async () => {
		id = (await assessmentOf(await post(input({ name: 'Kuis 1' })))).id;
	});

	it('takes a new name, component and rubric, from any parallel section', async () => {
		const change = { name: ' Kuis Satu ', componentId: uas, hasRubric: false };

		const response = await patch(id, change, sectionB);

		expect(response.status).toBe(200);
		expect(await assessmentOf(response)).toMatchObject({ ...change, name: 'Kuis Satu' });
		expect(await listed(sectionA)).toEqual([[], [['Kuis Satu', null]]]);
	});

	it('is published once, and the time does not move until it is withdrawn', async () => {
		const first = await assessmentOf(await patch(id, { isPublished: true }));
		expect(first.publishedAt).not.toBeNull();
		await env.DB.prepare('update assessments set published_at = 5').run();

		const again = await assessmentOf(await patch(id, { isPublished: true }));
		expect(again.publishedAt).toBe(new Date(5).toISOString());
		const renamed = await assessmentOf(await patch(id, { name: 'Kuis Satu' }));
		expect(renamed.publishedAt).toBe(new Date(5).toISOString());
		const withdrawn = await assessmentOf(await patch(id, { isPublished: false }));
		expect(withdrawn.publishedAt).toBeNull();
	});

	it('keeps its own name in another case, but takes no other one', async () => {
		await post(input({ name: 'Kuis 2' }));

		expect((await patch(id, { name: 'KUIS 1' })).status).toBe(200);
		expect(await outcomeOf(await patch(id, { name: 'kuis 2' }))).toEqual([
			409,
			'already_exists',
			[{ field: 'name', code: 'taken' }]
		]);
		expect(await stored(id)).toMatchObject({ name: 'KUIS 1' });
	});

	it('takes nothing from another scheme, neither a component nor a section', async () => {
		const other = await otherScheme();
		const before = await stored(id);
		const missing = [404, 'assessment_not_found', []];
		const unavailable = [{ field: 'componentId', code: 'unavailable' }];

		const moved = await patch(id, { componentId: other.componentId, name: 'Pindah' });
		expect(await outcomeOf(moved)).toEqual([422, 'validation_failed', unavailable]);
		const fromOther = await patch(id, { name: 'Lain' }, other.sectionId);
		expect(await outcomeOf(fromOther)).toEqual(missing);
		expect(await outcomeOf(await patch(MISSING_ID, { name: 'Lain' }))).toEqual(missing);
		expect(await stored(id)).toEqual(before);
	});

	it('needs at least one field of the right type', async () => {
		const names = ['name', 'componentId', 'hasRubric', 'isPublished'];
		const required = names.map((field) => ({ field, code: 'required' }));
		const wrong = [
			{ field: 'name', code: 'required' },
			{ field: 'isPublished', code: 'invalid' }
		];
		const refused = (fields: unknown[]) => [422, 'validation_failed', fields];

		expect(await outcomeOf(await patch(id, {}))).toEqual(refused(required));
		const sent = { isPublished: 'ya', name: ' ' };
		expect(await outcomeOf(await patch(id, sent))).toEqual(refused(wrong));
	});

	it('is closed to students, who cannot make one either', async () => {
		const student = await createAccount('1001', 'student');
		await enroll(sectionA, student.id);
		const before = await stored(id);

		expect((await post(input(), sectionA, student)).status).toBe(403);
		expect((await patch(id, { name: 'Lain' }, sectionA, student)).status).toBe(403);
		expect(await count('assessments')).toBe(1);
		expect(await stored(id)).toEqual(before);
	});
});
