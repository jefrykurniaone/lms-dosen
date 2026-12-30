import { describe, expect, it } from 'vitest';
import { ApiError } from '#lib/server/api-error.ts';
import {
	MAXIMUM_INSTRUCTIONS_LENGTH,
	readAssignmentChange,
	readAssignmentInput
} from '#lib/server/assignment-input.ts';

const NOW = new Date('2027-01-05T10:00:00.000Z');
const TITLE_LIMIT = 150;
const SAMPLE = {
	title: '  Esai Logika  ',
	instructions: 'Baris satu\n  Baris dua\n',
	kind: 'individual',
	dueAt: '2027-01-05T23:59:59.999+07:00',
	attachmentFileIds: ['satu', 'dua']
};

function fieldsOf(read: () => unknown): unknown {
	try {
		read();
	} catch (error) {
		if (error instanceof ApiError && error.status === 422) return error.fields;
		throw error;
	}
	throw new Error('The input was accepted');
}

function refused(change: Record<string, unknown>) {
	return fieldsOf(() => readAssignmentInput({ ...SAMPLE, ...change }, NOW));
}

describe('a new assignment', () => {
	it('keeps the lines of the instructions and trims the title only', () => {
		expect(readAssignmentInput(SAMPLE, NOW)).toEqual({
			title: 'Esai Logika',
			instructions: SAMPLE.instructions,
			kind: 'individual',
			dueAt: new Date('2027-01-05T16:59:59.999Z'),
			attachmentFileIds: ['satu', 'dua']
		});
	});

	it('takes empty instructions, no attachment and three attachments', () => {
		const bare = { ...SAMPLE, instructions: '', attachmentFileIds: [] };
		expect(readAssignmentInput(bare, NOW).instructions).toBe('');
		const full = { ...SAMPLE, attachmentFileIds: ['a', 'b', 'c'] };
		expect(readAssignmentInput(full, NOW).attachmentFileIds).toHaveLength(3);
	});

	it('takes a title and instructions at their limits', () => {
		const longest = {
			...SAMPLE,
			title: 'a'.repeat(TITLE_LIMIT),
			instructions: 'b'.repeat(MAXIMUM_INSTRUCTIONS_LENGTH)
		};
		expect(MAXIMUM_INSTRUCTIONS_LENGTH).toBe(10_000);
		expect(readAssignmentInput(longest, NOW).title).toHaveLength(TITLE_LIMIT);
	});

	it.each([
		['title', undefined, 'required'],
		['title', '   ', 'required'],
		['title', 'a'.repeat(TITLE_LIMIT + 1), 'too_long'],
		['instructions', undefined, 'required'],
		['instructions', 'b'.repeat(10_001), 'too_long'],
		['kind', 'pair', 'invalid'],
		['dueAt', undefined, 'required'],
		['dueAt', '', 'required'],
		['dueAt', '2027-01-06', 'invalid'],
		['dueAt', '2027-01-06T23:59', 'invalid'],
		['dueAt', '2027-02-30T10:00:00Z', 'invalid'],
		['dueAt', '2027-13-01T10:00:00Z', 'invalid'],
		['dueAt', '2027-01-06T24:00:00Z', 'invalid'],
		['attachmentFileIds', undefined, 'invalid'],
		['attachmentFileIds', 'satu', 'invalid'],
		['attachmentFileIds', [''], 'invalid'],
		['attachmentFileIds', [7], 'invalid'],
		['attachmentFileIds', ['satu', 'satu'], 'invalid'],
		['attachmentFileIds', ['a', 'b', 'c', 'd'], 'too_many']
	])('refuses %s as %j', (field, value, code) => {
		expect(refused({ [field]: value })).toEqual([{ field, code }]);
	});

	it('wants the deadline after the server clock', () => {
		const past = [{ field: 'dueAt', code: 'not_future' }];
		expect(refused({ dueAt: NOW.toISOString() })).toEqual(past);
		const next = new Date(NOW.getTime() + 1).toISOString();
		expect(readAssignmentInput({ ...SAMPLE, dueAt: next }, NOW).dueAt.toISOString()).toBe(next);
	});

	it('names every wrong field at once', () => {
		const fields = fieldsOf(() => readAssignmentInput(null, NOW)) as { field: string }[];
		const names = ['title', 'instructions', 'kind', 'dueAt', 'attachmentFileIds'];
		expect(fields.map(({ field }) => field)).toEqual(names);
	});
});

describe('a change of an assignment', () => {
	it('reads only the fields that are sent, with a deadline of any time', () => {
		const sent = { dueAt: '2000-01-01T00:00:00Z', isClosed: false, unknown: 1 };
		expect(readAssignmentChange(sent)).toEqual({
			dueAt: new Date('2000-01-01T00:00:00.000Z'),
			isClosed: false
		});
	});

	it('refuses a wrong value and an empty change', () => {
		expect(fieldsOf(() => readAssignmentChange({ isClosed: 'yes' }))).toEqual([
			{ field: 'isClosed', code: 'invalid' }
		]);
		expect(fieldsOf(() => readAssignmentChange({ title: null }))).toEqual([
			{ field: 'title', code: 'required' }
		]);
		expect(fieldsOf(() => readAssignmentChange({}))).toHaveLength(6);
	});
});
