import { env } from 'cloudflare:workers';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '#lib/server/db/client.ts';
import { compileQuery, valueFor } from '#lib/server/db/compiled-query.ts';
import { files } from '#lib/server/db/coursework-schema.ts';
import { users } from '#lib/server/db/schema.ts';
import { count, createAccount, createFileRow, type TestAccount } from '../../../../test/setup.ts';

const EARLIER = new Date('2026-01-01T00:00:00.001Z');
const LATER = new Date('2026-01-01T00:00:00.002Z');

let lecturer: TestAccount;
let student: TestAccount;

const insertFile = compileQuery(() =>
	getDb()
		.insert(files)
		.values({
			id: sql.placeholder('id'),
			name: 'contoh.pdf',
			format: 'pdf',
			sizeBytes: 1,
			state: 'stored',
			uploadedBy: sql.placeholder('uploadedBy'),
			createdAt: sql.placeholder('createdAt')
		})
		.returning({ id: files.id, createdAt: files.createdAt })
);

const filesOf = compileQuery(() =>
	getDb()
		.select({ id: files.id })
		.from(files)
		.where(
			and(
				eq(files.uploadedBy, sql.placeholder('uploadedBy')),
				eq(files.state, sql.placeholder('state'))
			)
		)
);

function storedTimes() {
	return env.DB.prepare(
		'select id, created_at, typeof(created_at) as type from files order by id'
	).all();
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	student = await createAccount('0100001', 'student');
});

describe('compileQuery', () => {
	it('keeps the values of consecutive and simultaneous runs apart', async () => {
		const ofLecturer = await createFileRow(lecturer);
		const ofStudent = await createFileRow(student);
		const lecturerValues = { uploadedBy: lecturer.id, state: 'stored' };
		const studentValues = { uploadedBy: student.id, state: 'stored' };

		expect(await filesOf.execute(lecturerValues)).toEqual([{ id: ofLecturer }]);
		expect(await filesOf.execute(studentValues)).toEqual([{ id: ofStudent }]);
		expect(await filesOf.execute({ ...studentValues, state: 'attached' })).toEqual([]);
		expect(
			await Promise.all([filesOf.execute(lecturerValues), filesOf.execute(studentValues)])
		).toEqual([[{ id: ofLecturer }], [{ id: ofStudent }]]);
	});

	it('keeps the values of two statements in one batch apart', async () => {
		const ofLecturer = await createFileRow(lecturer);
		const ofStudent = await createFileRow(student);

		const answers = await env.DB.batch([
			filesOf.bind({ uploadedBy: student.id, state: 'stored' }),
			filesOf.bind({ uploadedBy: lecturer.id, state: 'stored' })
		]);

		expect(answers.map(({ results }) => results)).toEqual([
			[{ id: ofStudent }],
			[{ id: ofLecturer }]
		]);
	});

	it('builds the query at its first use and never again', async () => {
		const build = vi.fn(() =>
			getDb()
				.select({ id: users.id })
				.from(users)
				.where(eq(users.id, sql.placeholder('id')))
		);
		const user = compileQuery(build);
		expect(build).not.toHaveBeenCalled();

		await user.execute({ id: lecturer.id });
		await user.execute({ id: student.id });
		await env.DB.batch([user.bind({ id: lecturer.id })]);

		expect(build).toHaveBeenCalledOnce();
	});

	it('stores and reads a timestamp as an ordinary Drizzle query does', async () => {
		const row = { uploadedBy: lecturer.id, createdAt: EARLIER };
		await getDb()
			.insert(files)
			.values({ ...row, id: 'a', name: 'a.pdf', format: 'pdf', sizeBytes: 1, state: 'stored' });

		const inserted = await insertFile.execute({ ...row, id: 'b' });
		await env.DB.batch([insertFile.bind({ ...row, id: 'c' })]);

		expect(inserted).toEqual([{ id: 'b', createdAt: EARLIER }]);
		const stored = { created_at: EARLIER.getTime(), type: 'integer' };
		expect((await storedTimes()).results).toEqual([
			{ id: 'a', ...stored },
			{ id: 'b', ...stored },
			{ id: 'c', ...stored }
		]);
	});

	it('keeps columns of the same name in joined tables apart', async () => {
		await insertFile.execute({ id: 'a', uploadedBy: lecturer.id, createdAt: EARLIER });
		const uploads = compileQuery(() =>
			getDb()
				.select({ id: files.id, name: files.name, uploader: { id: users.id, name: users.name } })
				.from(files)
				.innerJoin(users, eq(users.id, files.uploadedBy))
				.where(eq(files.id, sql.placeholder('id')))
		);

		expect(await uploads.execute({ id: 'a' })).toEqual([
			{ id: 'a', name: 'contoh.pdf', uploader: { id: lecturer.id, name: 'Nama dosen.satu' } }
		]);
	});

	it('refuses to run without one of its values', async () => {
		const values = { id: 'a', createdAt: EARLIER };

		await expect(insertFile.execute(values)).rejects.toThrow('uploadedBy');
		expect(() => insertFile.bind(values)).toThrow('uploadedBy');
		expect(await count('files')).toBe(0);
	});
});

describe('valueFor', () => {
	it('compares a timestamp column with a Date', async () => {
		await insertFile.execute({ id: 'a', uploadedBy: lecturer.id, createdAt: EARLIER });
		await insertFile.execute({ id: 'b', uploadedBy: lecturer.id, createdAt: LATER });
		const createdAfter = compileQuery(() =>
			getDb()
				.select({ id: files.id })
				.from(files)
				.where(gt(files.createdAt, valueFor(files.createdAt, 'moment')))
				.orderBy(asc(files.id))
		);

		expect(await createdAfter.execute({ moment: EARLIER })).toEqual([{ id: 'b' }]);
		const [answer] = await env.DB.batch([createdAfter.bind({ moment: new Date(0) })]);
		expect(answer?.results).toEqual([{ id: 'a' }, { id: 'b' }]);
	});
});
