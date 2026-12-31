export type ParsedHundredths =
	{ value: number | null } | { problem: 'invalid' | 'out_of_range' | 'too_precise' };

const HUNDREDTHS_PER_UNIT = 100;
const MAXIMUM = 10_000;
const DECIMAL_PLACES = 2;
const DECIMAL_NUMBER = /^(\d+)(?:[.,](\d+))?$/;

export function parseHundredths(text: string): ParsedHundredths {
	const trimmed = text.trim();
	if (trimmed === '') return { value: null };

	const match = DECIMAL_NUMBER.exec(trimmed);
	if (!match) return { problem: 'invalid' };

	const [, units, decimals = ''] = match;
	const hundredths = decimals.slice(0, DECIMAL_PLACES).padEnd(DECIMAL_PLACES, '0');
	const value = Number(units) * HUNDREDTHS_PER_UNIT + Number(hundredths);
	if (value > MAXIMUM) return { problem: 'out_of_range' };
	if (decimals.length > DECIMAL_PLACES) return { problem: 'too_precise' };
	return { value };
}

const formats = new Map<string, Intl.NumberFormat>();

function formatFor(locale: string): Intl.NumberFormat {
	const known = formats.get(locale);
	if (known) return known;
	const format = new Intl.NumberFormat(locale, {
		maximumFractionDigits: DECIMAL_PLACES,
		useGrouping: false
	});
	formats.set(locale, format);
	return format;
}

export function formatHundredths(value: number, locale: string): string {
	return formatFor(locale).format(value / HUNDREDTHS_PER_UNIT);
}
