import { expect, it } from 'vitest';
import { endOfWibMinute, formatWib, wibDateOf, wibMinuteOf } from '#lib/wib-time.ts';

it.each([
	['2026-12-30T16:59:59.999Z', '2026-12-30'],
	['2026-12-30T17:00:00.000Z', '2026-12-31'],
	['2026-12-31T17:00:00.000Z', '2027-01-01'],
	['2027-01-01T03:00:00.000Z', '2027-01-01']
])('gives %s the WIB date %s', (moment, date) => {
	expect(wibDateOf(new Date(moment))).toBe(date);
});

it.each([
	['2027-01-04T19:30:00.000Z', '2027-01-05T02:30'],
	['2027-01-05T16:59:59.999Z', '2027-01-05T23:59'],
	['2027-01-05T17:00:00.000Z', '2027-01-06T00:00']
])('gives %s the WIB minute %s', (moment, minute) => {
	expect(wibMinuteOf(new Date(moment))).toBe(minute);
});

it('lets a deadline last to the end of its WIB minute', () => {
	const sent = endOfWibMinute('2027-01-05T23:59');

	expect(sent).toBe('2027-01-05T23:59:59.999+07:00');
	expect(new Date(sent).toISOString()).toBe('2027-01-05T16:59:59.999Z');
});

it('shows the WIB date and clock in the chosen language', () => {
	const moment = new Date('2027-01-04T19:30:00.000Z');

	expect(formatWib(moment, 'id')).toMatch(/^5 Jan 2027\D+02\.30$/);
	expect(formatWib(moment, 'en')).toMatch(/^Jan 5, 2027\D+2:30\sAM$/);
});
