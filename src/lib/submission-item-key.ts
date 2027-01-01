import type { SubmissionItem } from '#lib/server/submissions.ts';

function identityOf(item: SubmissionItem): string {
	return 'file' in item ? item.file.id : item.url;
}

export function itemKeyOf(
	items: readonly SubmissionItem[],
	item: SubmissionItem,
	index: number
): string {
	const identity = identityOf(item);
	const isRepeat = items.findIndex((other) => identityOf(other) === identity) < index;
	return isRepeat ? `${identity} ${index}` : identity;
}
