const BYTES_PER_KILOBYTE = 1000;
const ROUNDS_UP_FROM = 0.99995;

const LARGE_UNITS = [
	{ unit: 'megabyte', bytes: BYTES_PER_KILOBYTE * BYTES_PER_KILOBYTE },
	{ unit: 'kilobyte', bytes: BYTES_PER_KILOBYTE }
];
const BYTE = { unit: 'byte', bytes: 1 };

export function formatFileSize(sizeBytes: number, locale: string): string {
	const { unit, bytes } =
		LARGE_UNITS.find((candidate) => sizeBytes >= candidate.bytes * ROUNDS_UP_FROM) ?? BYTE;
	const format = new Intl.NumberFormat(locale, {
		style: 'unit',
		unit,
		maximumFractionDigits: 1
	});
	return format.format(sizeBytes / bytes);
}
