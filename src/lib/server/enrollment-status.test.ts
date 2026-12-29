import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EnrollmentView } from '#lib/server/enrollments.ts';
import {
	createAccount,
	createSampleSection,
	enroll,
	everyStoredValue,
	SAMPLE_KEY,
	send,
	type TestAccount
} from '../../../test/setup.ts';

const STUDENT_NUMBER = '00012345';
const MISSING_ID = '00000000-0000-4000-8000-00000000dead';
const REMOVE = { status: 'removed' };
const REACTIVATE = { status: 'active' };

let lecturer: TestAccount;
let student: TestAccount;
let sectionId: string;
let enrollmentId: string;

async function enrolled(section: string, studentId: string): Promise<string> {
	await enroll(section, studentId);
	const found = await env.DB.prepare(
		'select id from enrollments where section_id = ? and student_id = ?'
	)
		.bind(section, studentId)
		.first<string>('id');
	return String(found);
}

type Change = {
	section?: string;
	id?: string;
	body?: unknown;
	headers?: Record<string, string>;
};

function change({
	section = sectionId,
	id = enrollmentId,
	body = REMOVE,
	headers = {}
}: Change = {}) {
	const path = `/api/sections/${section}/enrollments/${id}`;
	return send('PATCH', path, body, { cookie: lecturer.cookie, ...headers });
}

async function expectRefusal(attempt: Change, status: number, code: string) {
	const before = await everyStoredValue();
	const response = await change(attempt);
	expect(response.status).toBe(status);
	expect(await response.json()).toMatchObject({ error: { code } });
	expect(await everyStoredValue()).toBe(before);
}

function list(query = '', { cookie } = lecturer) {
	const path = `/api/sections/${sectionId}/enrollments${query}`;
	return send('GET', path, undefined, { cookie });
}

async function listed(query = ''): Promise<EnrollmentView[]> {
	const response = await list(query);
	expect(response.status).toBe(200);
	return (await response.json<{ enrollments: EnrollmentView[] }>()).enrollments;
}

async function openStatus(section: string): Promise<number> {
	const response = await send('GET', `/api/sections/${section}`, undefined, {
		cookie: student.cookie
	});
	return response.status;
}

function expectedView() {
	return {
		id: enrollmentId,
		student: { id: student.id, studentNumber: STUDENT_NUMBER, name: `Nama ${STUDENT_NUMBER}` }
	};
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount(STUDENT_NUMBER, 'student');
	sectionId = await createSampleSection(lecturer);
	enrollmentId = await enrolled(sectionId, student.id);
});

describe('PATCH /api/sections/:sectionId/enrollments/:enrollmentId', () => {
	it('closes that section at once and leaves the other one open', async () => {
		const otherSectionId = await createSampleSection(lecturer, '1B');
		await enroll(otherSectionId, student.id);
		expect(await openStatus(sectionId)).toBe(200);

		const response = await change();

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ enrollment: expectedView() });
		expect(await openStatus(sectionId)).toBe(404);
		expect(await openStatus(otherSectionId)).toBe(200);
	});

	it('gives the same enrollment back on reactivation', async () => {
		await change();

		const response = await change({ body: REACTIVATE });

		expect(await response.json()).toEqual({ enrollment: expectedView() });
		expect(await listed()).toEqual([expectedView()]);
		expect(await openStatus(sectionId)).toBe(200);
	});

	it('is safe to send again', async () => {
		await change();
		const before = await everyStoredValue();

		const response = await change();

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ enrollment: expectedView() });
		expect(await everyStoredValue()).toBe(before);
	});

	it('lets an import reactivate the same enrollment', async () => {
		await change();
		const students = [{ studentNumber: STUDENT_NUMBER, name: 'x', passwordKey: SAMPLE_KEY }];
		const batch = { importId: crypto.randomUUID(), batchNumber: 0, students };

		await send('POST', `/api/sections/${sectionId}/enrollments`, batch, {
			cookie: lecturer.cookie
		});

		expect(await listed()).toEqual([expectedView()]);
	});

	it('answers 404 for an enrollment outside this section', async () => {
		const otherSectionId = await createSampleSection(lecturer, '1B');
		const elsewhere = await enrolled(otherSectionId, student.id);

		await expectRefusal({ id: elsewhere }, 404, 'enrollment_not_found');
		await expectRefusal({ id: MISSING_ID }, 404, 'enrollment_not_found');
	});

	it('answers 404 for the section of another lecturer', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');
		const otherSectionId = await createSampleSection(other);
		const theirs = await enrolled(otherSectionId, student.id);

		await expectRefusal({ section: otherSectionId, id: theirs }, 404, 'section_not_found');
		await expectRefusal({ id: theirs }, 404, 'enrollment_not_found');
	});

	it('answers 403 to an enrolled student', async () => {
		await expectRefusal({ headers: { cookie: student.cookie } }, 403, 'forbidden');
	});

	it('answers 404 to a student of another section of the same lecturer', async () => {
		const outsider = await createAccount('00012346', 'student');
		await enroll(await createSampleSection(lecturer, '1B'), outsider.id);

		await expectRefusal({ headers: { cookie: outsider.cookie } }, 404, 'section_not_found');
	});

	it('answers 404 to a student removed from this section, who cannot come back alone', async () => {
		await change();
		const attempt = { body: REACTIVATE, headers: { cookie: student.cookie } };

		await expectRefusal(attempt, 404, 'section_not_found');
	});

	it.each([
		['without a session', { cookie: '' }, 401, 'unauthenticated'],
		['from another site', { origin: 'https://other.example' }, 403, 'cross_site_request']
	])('is refused %s', async (_case, headers, status, code) => {
		await expectRefusal({ headers }, status, code);
	});

	it.each([[{}], [null], [{ status: 'deleted' }]])('answers 422 for the body %j', async (body) => {
		await expectRefusal({ body }, 422, 'validation_failed');
	});
});

describe('GET /api/sections/:sectionId/enrollments', () => {
	it('lists the removed students only when asked for them', async () => {
		const classmate = await createAccount('00012346', 'student');
		await enroll(sectionId, classmate.id);
		await change();

		expect(await listed('?status=removed')).toEqual([expectedView()]);
		expect((await listed()).map(({ student }) => student.id)).toEqual([classmate.id]);
	});

	it.each(['?status=active', '?status=deleted', '?status='])(
		'answers 422 for %s',
		async (query) => {
			const response = await list(query);

			expect(response.status).toBe(422);
			expect(await response.json()).toMatchObject({
				error: { code: 'validation_failed', fields: [{ field: 'status', code: 'invalid' }] }
			});
		}
	);

	it('keeps the removed list to the owner', async () => {
		const other = await createAccount('dosen.dua', 'lecturer');

		expect((await list('?status=removed', other)).status).toBe(404);
		expect((await list('?status=removed', student)).status).toBe(403);
		expect((await list('?status=removed', { id: '', cookie: '' })).status).toBe(401);
	});
});
