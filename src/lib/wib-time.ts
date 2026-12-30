const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const WIB_OFFSET = '+07:00';
const DATE_LENGTH = 'YYYY-MM-DD'.length;
const MINUTE_LENGTH = 'YYYY-MM-DDTHH:mm'.length;
const LAST_MOMENT_OF_MINUTE = ':59.999';

function wibClockOf(moment: Date): Date {
	return new Date(moment.getTime() + WIB_OFFSET_MS);
}

export function wibDateOf(moment: Date): string {
	return wibClockOf(moment).toISOString().slice(0, DATE_LENGTH);
}

export function wibMinuteOf(moment: Date): string {
	return wibClockOf(moment).toISOString().slice(0, MINUTE_LENGTH);
}

export function endOfWibMinute(minute: string): string {
	return `${minute}${LAST_MOMENT_OF_MINUTE}${WIB_OFFSET}`;
}

export function formatWib(moment: Date, locale: string): string {
	const format = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
		timeZone: 'UTC'
	});
	return format.format(wibClockOf(moment));
}
