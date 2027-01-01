import { describe, expect, it } from 'vitest';
import type { SubmissionItem } from '#lib/server/submissions.ts';
import { itemKeyOf } from '#lib/submission-item-key.ts';

const FILE: SubmissionItem = {
	file: { id: 'file-1', name: 'esai.pdf', format: 'pdf', sizeBytes: 1 }
};
const LINK: SubmissionItem = { url: 'https://youtu.be/abc' };

const keysOf = (items: SubmissionItem[]) =>
	items.map((item, index) => itemKeyOf(items, item, index));

describe('itemKeyOf', () => {
	it('names a file by its id and a link by its address', () => {
		expect(keysOf([FILE, LINK])).toEqual(['file-1', 'https://youtu.be/abc']);
	});

	it('keeps the key of an item that moves', () => {
		expect(keysOf([LINK, FILE])).toEqual(['https://youtu.be/abc', 'file-1']);
	});

	it('tells a repeated item from the first one', () => {
		const [first, second] = keysOf([LINK, LINK]);
		expect(second).not.toBe(first);
	});
});
