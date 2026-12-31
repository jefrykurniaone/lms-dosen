import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
	count,
	createAccount,
	createAssessment,
	createSampleSection,
	enroll,
	everyStoredValue,
	insertRow,
	send,
	type Row,
	type TestAccount
} from '../../../../test/setup.ts';

type Identity = { course_id: string; program_id: string; term_id: string };

const TIMES = { created_at: 0, updated_at: 0 };
const SCHEME_TABLES = ['grading_schemes', 'grading_components', 'assessments'];
const SCHEME = {
	revision: 1,
	rubric_minimums: '[0,2000,4100,6100,8100]',
	letter_grades: '[{"name":"E","minimum":0}]',
	...TIMES
};

let lecturer: TestAccount;
let sectionId: string;
let identity: Identity;

async function insert(table: string, row: Row): Promise<string> {
	const id = crypto.randomUUID();
	await insertRow(table, { id, ...row });
	return id;
}

function scheme(change: Row = {}): Promise<string> {
	return insert('grading_schemes', { lecturer_id: lecturer.id, ...identity, ...SCHEME, ...change });
}

function component(scheme_id: string, weight = 10_000): Promise<string> {
	return insert('grading_components', { scheme_id, name: 'Tugas', weight, position: 0 });
}

const remove = (path: string) =>
	send('DELETE', `/api/${path}`, undefined, { cookie: lecturer.cookie });
const run = (query: string, id: string) => env.DB.prepare(query).bind(id).run();
const rowsLeft = () => Promise.all(SCHEME_TABLES.map(count));

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
	const query = 'select course_id, program_id, term_id from sections where id = ?';
	identity = (await env.DB.prepare(query).bind(sectionId).first<Identity>())!;
});

describe('a scheme whose sections are gone', () => {
	it.each([
		['courses', 'course_id'],
		['programs', 'program_id'],
		['terms', 'term_id']
	] as const)('does not hold back the deletion of %s', async (collection, column) => {
		const first = await component(await scheme());
		await createAssessment(first);
		await createAssessment(first);
		const path = `${collection}/${identity[column]}`;

		expect((await remove(path)).status).toBe(409);
		expect(await rowsLeft()).toEqual([1, 1, 2]);

		expect((await remove(`sections/${sectionId}`)).status).toBe(204);
		expect(await rowsLeft()).toEqual([1, 1, 2]);
		expect((await remove(path)).status).toBe(204);
		expect(await rowsLeft()).toEqual([0, 0, 0]);
	});
});

describe('the grading tables', () => {
	it('refuse rows that break a rule', async () => {
		const student = await createAccount('90000000001', 'student');
		const outsider = await createAccount('90000000002', 'student');
		await enroll(sectionId, student.id);
		const scheme_id = await scheme();
		const component_id = await component(scheme_id);
		const assessment_id = await createAssessment(component_id, { name_key: 'esai' });
		const term_id = await insert('terms', { start_year: 2050, parity: 'odd', ...TIMES });
		const otherScheme = await scheme({ term_id });
		const own = { assessment_id, section_id: sectionId, student_id: student.id };
		const score = { ...own, value: 0, updated_at: 0 };
		const change = { ...own, id: '1', cause: 'typed', changed_by: lecturer.id, changed_at: 0 };
		await insertRow('scores', score);
		const refused: [string, Row, string][] = [
			['scores', score, 'UNIQUE'],
			['scores', { ...score, student_id: outsider.id }, 'FOREIGN KEY'],
			['score_changes', { ...change, cause: 'guess' }, 'CHECK'],
			['score_changes', { ...change, student_id: outsider.id }, 'FOREIGN KEY']
		];
		for (const [table, row, constraint] of refused) {
			await expect(insertRow(table, row)).rejects.toThrow(`${constraint} constraint failed`);
		}
		for (const weight of [0, 10_001]) {
			await expect(component(scheme_id, weight)).rejects.toThrow('CHECK');
		}
		for (const value of [-1, 10_001]) {
			await expect(
				run(`update scores set value = ${value} where student_id = ?`, student.id)
			).rejects.toThrow('CHECK');
		}
		await expect(scheme()).rejects.toThrow('UNIQUE');
		await expect(createAssessment(component_id, { name_key: 'esai' })).rejects.toThrow('UNIQUE');
		await expect(createAssessment(component_id, { scheme_id: otherScheme })).rejects.toThrow(
			'FOREIGN KEY'
		);
	});

	it('hold one assignment per assessment and section, and one assessment per assignment', async () => {
		const component_id = await component(await scheme());
		const assignment = (title: string) =>
			insert('assignments', {
				section_id: sectionId,
				title,
				instructions: '',
				kind: 'individual',
				due_at: 0,
				...TIMES
			});
		const [first, second] = [await assignment('Esai'), await assignment('Kuis')];
		const [essay, quiz] = [
			await createAssessment(component_id),
			await createAssessment(component_id)
		];
		const link = (assessment_id: string, assignment_id: string) =>
			insertRow('assessment_links', { assessment_id, section_id: sectionId, assignment_id });
		await link(essay, first);

		await expect(link(essay, second)).rejects.toThrow('UNIQUE');
		await expect(link(quiz, first)).rejects.toThrow('UNIQUE');

		await run('delete from assignments where id = ?', first);
		expect(await count('assessment_links')).toBe(0);
		expect(await count('assessments')).toBe(2);
		await link(essay, second);
		await run('delete from assessments where id = ?', essay);
		expect(await count('assessment_links')).toBe(0);
		expect(await count('assignments')).toBe(1);
	});

	it('keep scores and their history from disappearing with something else', async () => {
		const student = await createAccount('90000000001', 'student');
		await enroll(sectionId, student.id);
		const scheme_id = await scheme();
		const component_id = await component(scheme_id);
		const own = { section_id: sectionId, student_id: student.id };
		const assessment = () => createAssessment(component_id);
		const [scored, groupScored, changed] = [
			await assessment(),
			await assessment(),
			await assessment()
		];
		const assignment_id = await insert('assignments', {
			section_id: sectionId,
			title: 'Proyek',
			instructions: '',
			kind: 'group',
			due_at: 0,
			...TIMES
		});
		const group = { assignment_id, name: 'Kelompok 1', name_key: 'kelompok 1', ...TIMES };
		const group_id = await insert('assignment_groups', group);
		const value = { value: 8250, updated_at: 0 };
		await insertRow('scores', { assessment_id: scored, ...own, ...value });
		const groupScore = { assessment_id: groupScored, section_id: sectionId, group_id, ...value };
		await insertRow('group_scores', groupScore);
		const history = { cause: 'typed', new_value: 8250, changed_by: lecturer.id, changed_at: 0 };
		await insert('score_changes', { assessment_id: changed, ...own, ...history });
		const before = await everyStoredValue();

		for (const [table, id] of [
			['assessments', scored],
			['assessments', groupScored],
			['assessments', changed],
			['assignment_groups', group_id],
			['grading_components', component_id],
			['grading_schemes', scheme_id]
		] as const) {
			const deletion = run(`delete from ${table} where id = ?`, id);
			await expect(deletion).rejects.toThrow('FOREIGN KEY');
		}
		const enrollment = run('delete from enrollments where student_id = ?', student.id);
		await expect(enrollment).rejects.toThrow('FOREIGN KEY');
		expect(await everyStoredValue()).toBe(before);
	});
});
