import { describe, expect, it } from 'vitest';
import { formatFileSize } from '#lib/file-size.ts';

describe('formatFileSize', () => {
	it.each([
		[1, '1 byte'],
		[999, '999 byte'],
		[1000, '1 kB'],
		[15_500, '15.5 kB'],
		[999_949, '999.9 kB'],
		[999_950, '1 MB'],
		[1_000_000, '1 MB'],
		[25_000_000, '25 MB']
	])('counts %d bytes in decimal units', (sizeBytes, expected) => {
		expect(formatFileSize(sizeBytes, 'en')).toBe(expected);
	});

	it('writes the decimal mark of the language', () => {
		expect(formatFileSize(1_500_000, 'id')).toBe('1,5 MB');
	});
});
