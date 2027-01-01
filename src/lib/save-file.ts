const ADDRESS_LIFETIME_MS = 60_000;
const NOT_IN_FILE_NAME = /[^\p{L}\p{N}]+/gu;

export function fileNamePart(text: string): string {
	return text.replace(NOT_IN_FILE_NAME, '-');
}

export function saveFile(content: Blob, fileName: string): void {
	const address = URL.createObjectURL(content);
	const link = document.createElement('a');
	link.href = address;
	link.download = fileName;
	link.click();
	setTimeout(() => URL.revokeObjectURL(address), ADDRESS_LIFETIME_MS);
}
