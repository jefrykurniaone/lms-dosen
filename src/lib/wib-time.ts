const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DATE_LENGTH = 'YYYY-MM-DD'.length;

export function wibDateOf(moment: Date): string {
	return new Date(moment.getTime() + WIB_OFFSET_MS).toISOString().slice(0, DATE_LENGTH);
}
