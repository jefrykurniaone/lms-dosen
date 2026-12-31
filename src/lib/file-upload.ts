import { apiRequest, ApiRequestError } from '#lib/api-client.ts';
import { failureCode } from '#lib/auth-client.ts';
import { fileNameProblem, type FileNameProblem } from '#lib/file-rules.ts';
import type { ApiErrorBody, ApiErrorField } from '#lib/server/api-error.ts';
import type { FileView } from '#lib/server/file-store.ts';

export type UploadProblem =
	| 'name_required'
	| 'name_too_long'
	| 'name_invalid'
	| 'unsupported_format'
	| 'empty'
	| 'too_large'
	| 'length_required'
	| 'content_mismatch'
	| 'daily_limit'
	| 'storage_full'
	| 'too_slow'
	| 'network'
	| 'session_ended'
	| 'section_missing'
	| 'unexpected';

export type UploadTask = { result: Promise<FileView | null>; cancel: () => void };

export const MAXIMUM_TITLE_LENGTH = 150;

const CREATED = 201;
const NO_RESPONSE = 0;
const WHOLE_PERCENT = 100;
const EXTENSION = /\.[^.]+$/u;

const NAME_PROBLEMS: Record<FileNameProblem, UploadProblem> = {
	required: 'name_required',
	too_long: 'name_too_long',
	invalid: 'name_invalid',
	unsupported_format: 'unsupported_format'
};
const PROBLEMS_BY_CODE: Partial<Record<string, UploadProblem>> = {
	file_too_large: 'too_large',
	length_required: 'length_required',
	file_content_mismatch: 'content_mismatch',
	upload_limit_reached: 'daily_limit',
	storage_full: 'storage_full',
	request_failed: 'too_slow',
	network_error: 'network',
	unauthenticated: 'session_ended',
	section_not_found: 'section_missing'
};
const RETRYABLE: ReadonlySet<UploadProblem> = new Set(['network', 'too_slow', 'unexpected']);

export function titleFromFileName(name: string): string {
	return name.replace(EXTENSION, '').trim().slice(0, MAXIMUM_TITLE_LENGTH);
}

export function chosenFileProblem(
	{ name, size }: { name: string; size: number },
	maximumBytes: number
): UploadProblem | null {
	const nameProblem = fileNameProblem(name.trim());
	if (nameProblem) return NAME_PROBLEMS[nameProblem];
	if (size === 0) return 'empty';
	return size > maximumBytes ? 'too_large' : null;
}

function fieldProblem({ field, code }: ApiErrorField): UploadProblem {
	if (field === 'body') return 'empty';
	return NAME_PROBLEMS[code as FileNameProblem] ?? 'unexpected';
}

export function uploadProblemOf(error: unknown): UploadProblem {
	const code = failureCode(error);
	if (error instanceof ApiRequestError && code === 'validation_failed') {
		const [field] = error.fields;
		return field ? fieldProblem(field) : 'unexpected';
	}
	return PROBLEMS_BY_CODE[code] ?? 'unexpected';
}

export function isWorthRetrying(problem: UploadProblem): boolean {
	return RETRYABLE.has(problem);
}

export async function discardUpload(sectionId: string, fileId: string): Promise<void> {
	try {
		await apiRequest(`/api/sections/${sectionId}/files/${fileId}`, { method: 'DELETE' });
	} catch (error) {
		console.error(error);
	}
}

function noResponse(path: string): ApiRequestError {
	return new ApiRequestError({
		status: NO_RESPONSE,
		code: 'network_error',
		message: `POST ${path} got no response`
	});
}

function readFile(path: string, { status, responseText }: XMLHttpRequest): FileView {
	let payload: unknown;
	try {
		payload = JSON.parse(responseText);
	} catch (cause) {
		throw new ApiRequestError({
			status,
			code: 'unexpected_response',
			message: `${path} did not answer with JSON`,
			cause
		});
	}
	if (status !== CREATED) throw new ApiRequestError((payload as ApiErrorBody).error);
	return (payload as { file: FileView }).file;
}

function percentOf({ loaded, total }: ProgressEvent): number {
	return total > 0 ? Math.floor((loaded * WHOLE_PERCENT) / total) : 0;
}

function answerOf(request: XMLHttpRequest, path: string): Promise<FileView | null> {
	const settled = new Promise<boolean>((resolve, reject) => {
		request.onload = () => resolve(false);
		request.onabort = () => resolve(true);
		request.onerror = () => reject(noResponse(path));
	});
	return settled.then((isAborted) => (isAborted ? null : readFile(path, request)));
}

export function startUpload(
	sectionId: string,
	file: File,
	onprogress: (percent: number) => void
): UploadTask {
	const path = `/api/sections/${sectionId}/files?${new URLSearchParams({ name: file.name })}`;
	const request = new XMLHttpRequest();
	let isSent = false;
	let isCancelled = false;
	const answer = answerOf(request, path);
	request.upload.onprogress = (event) => onprogress(percentOf(event));
	request.upload.onload = () => (isSent = true);
	request.open('POST', path);
	request.setRequestHeader('content-type', 'application/octet-stream');
	request.send(file);

	const keepUnlessCancelled = async (stored: FileView | null) => {
		if (!isCancelled) return stored;
		if (stored) await discardUpload(sectionId, stored.id);
		return null;
	};
	const failUnlessCancelled = (error: unknown) => {
		if (isCancelled) return null;
		throw error;
	};
	const cancel = () => {
		isCancelled = true;
		if (!isSent) request.abort();
	};
	return { result: answer.then(keepUnlessCancelled, failUnlessCancelled), cancel };
}
