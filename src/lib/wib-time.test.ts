import { expect, it } from 'vitest';
import { wibDateOf } from '#lib/wib-time.ts';

it.each([
	['2026-12-30T16:59:59.999Z', '2026-12-30'],
	['2026-12-30T17:00:00.000Z', '2026-12-31'],
	['2026-12-31T17:00:00.000Z', '2027-01-01'],
	['2027-01-01T03:00:00.000Z', '2027-01-01']
])('gives %s the WIB date %s', (moment, date) => {
	expect(wibDateOf(new Date(moment))).toBe(date);
});
