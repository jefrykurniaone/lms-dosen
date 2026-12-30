const COPY_PREFIX = 'd1-';
const COPY_NAME = /^d1-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.sql$/;
const TO_THE_SECOND = 'YYYY-MM-DDTHH:mm:ss'.length;
const KEPT_COPIES = 8;

export function copyKey(takenAt: Date): string {
	const moment = takenAt.toISOString().slice(0, TO_THE_SECOND).replaceAll(':', '-');
	return `${COPY_PREFIX}${moment}Z.sql`;
}

async function storedCopies(bucket: R2Bucket): Promise<string[]> {
	const keys: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await bucket.list({ prefix: COPY_PREFIX, cursor });
		const copies = page.objects.filter(({ key, size }) => COPY_NAME.test(key) && size > 0);
		keys.push(...copies.map(({ key }) => key));
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor);
	return keys;
}

export async function deleteOldCopies(bucket: R2Bucket, newKey: string): Promise<string[]> {
	const oldestFirst = await storedCopies(bucket);
	if (!oldestFirst.includes(newKey)) {
		throw new Error(`The new copy ${newKey} is not stored, so no old copy was deleted`);
	}
	const surplus = oldestFirst.slice(0, -KEPT_COPIES);
	if (surplus.length > 0) await bucket.delete(surplus);
	return surplus;
}
