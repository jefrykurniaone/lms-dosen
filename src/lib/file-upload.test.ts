import { env, exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '#lib/api-client.ts';
import { MAXIMUM_FILE_BYTES, MAXIMUM_FILE_NAME_LENGTH } from '#lib/file-rules.ts';
import {
	chosenFileProblem,
	discardUpload,
	isWorthRetrying,
	MAXIMUM_TITLE_LENGTH,
	startUpload,
	titleFromFileName,
	uploadProblemOf
} from '#lib/file-upload.ts';
import {
	count,
	createAccount,
	createSampleSection,
	ORIGIN,
	SAMPLE_PDF,
	type TestAccount
} from '../../test/setup.ts';

type Listener = ((event: ProgressEvent) => void) | null;

class FakeRequest {
	static sent: FakeRequest[] = [];
	upload: { onprogress: Listener; onload: Listener } = { onprogress: null, onload: null };
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;
	onabort: (() => void) | null = null;
	status = 0;
	responseText = '';
	method = '';
	path = '';
	headers: Record<string, string> = {};
	body: Blob | null = null;
	isAborted = false;

	open(method: string, path: string) {
		this.method = method;
		this.path = path;
	}

	setRequestHeader(name: string, value: string) {
		this.headers[name] = value;
	}

	send(body: Blob) {
		this.body = body;
		FakeRequest.sent.push(this);
	}

	abort() {
		this.isAborted = true;
		this.onabort?.();
	}

	progress(loaded: number, total: number) {
		this.upload.onprogress?.({ loaded, total } as ProgressEvent);
	}

	finishSending() {
		this.upload.onload?.({} as ProgressEvent);
	}

	answer(status: number, responseText: string) {
		this.status = status;
		this.responseText = responseText;
		this.onload?.();
	}

	async deliver(cookie: string) {
		const response = await exports.default!.fetch(`${ORIGIN}${this.path}`, {
			method: this.method,
			headers: { ...this.headers, cookie, origin: ORIGIN },
			body: await this.body!.arrayBuffer()
		});
		this.answer(response.status, await response.text());
	}
}

const PDF = new File([SAMPLE_PDF], 'Bab 1 (ü).pdf');

let lecturer: TestAccount;
let sectionId: string;

function sent(): FakeRequest {
	return FakeRequest.sent.at(-1)!;
}

function signedFetch(path: string, init: RequestInit) {
	const headers = new Headers(init.headers);
	headers.set('cookie', lecturer.cookie);
	return exports.default!.fetch(`${ORIGIN}${path}`, { ...init, headers });
}

beforeEach(async () => {
	lecturer = await createAccount('dosen.satu', 'lecturer');
	sectionId = await createSampleSection(lecturer);
	FakeRequest.sent = [];
	vi.stubGlobal('XMLHttpRequest', FakeRequest);
	vi.stubGlobal('fetch', signedFetch);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('startUpload', () => {
	it('sends the file to the Kelas and returns what was stored', async () => {
		const task = startUpload(sectionId, PDF, () => {});

		expect(sent().method).toBe('POST');
		expect(sent().path).toContain(`/api/sections/${sectionId}/files?name=`);
		await sent().deliver(lecturer.cookie);

		const stored = await task.result;
		expect(stored).toMatchObject({ name: PDF.name, format: 'pdf', sizeBytes: PDF.size });
		expect(await (await env.FILES.get(stored!.id))?.text()).toBe(SAMPLE_PDF);
	});

	it('reports the progress in whole percent', () => {
		const percents: number[] = [];
		startUpload(sectionId, PDF, (percent) => percents.push(percent));

		sent().progress(1, 3);
		sent().progress(3, 3);
		sent().progress(0, 0);

		expect(percents).toEqual([33, 100, 0]);
	});

	it('fails with the code of the API', async () => {
		const task = startUpload(sectionId, new File(['bukan pdf'], 'salah.pdf'), () => {});
		await sent().deliver(lecturer.cookie);

		await expect(task.result).rejects.toBeInstanceOf(ApiRequestError);
		await expect(task.result).rejects.toMatchObject({
			code: 'file_content_mismatch',
			status: 422
		});
	});

	it('fails with network_error when the connection drops', async () => {
		const task = startUpload(sectionId, PDF, () => {});
		sent().onerror?.();

		await expect(task.result).rejects.toMatchObject({ code: 'network_error', status: 0 });
	});

	it('fails with unexpected_response for an answer that is not JSON', async () => {
		const task = startUpload(sectionId, PDF, () => {});
		sent().answer(502, '<h1>Bad gateway</h1>');

		await expect(task.result).rejects.toMatchObject({
			code: 'unexpected_response',
			status: 502
		});
	});
});

describe('cancelling an upload', () => {
	it('aborts while the file is still being sent', async () => {
		const task = startUpload(sectionId, PDF, () => {});

		task.cancel();

		expect(sent().isAborted).toBe(true);
		expect(await task.result).toBeNull();
		expect(await count('files')).toBe(0);
	});

	it('deletes the file when the server has stored it', async () => {
		const task = startUpload(sectionId, PDF, () => {});
		sent().finishSending();

		task.cancel();
		expect(sent().isAborted).toBe(false);
		await sent().deliver(lecturer.cookie);

		expect(await task.result).toBeNull();
		expect(await count('files')).toBe(0);
		expect((await env.FILES.list()).objects).toEqual([]);
	});

	it('stays quiet when a cancelled upload fails afterwards', async () => {
		const task = startUpload(sectionId, PDF, () => {});
		sent().finishSending();

		task.cancel();
		sent().onerror?.();

		expect(await task.result).toBeNull();
	});
});

describe('discardUpload', () => {
	it('deletes a stored file', async () => {
		const task = startUpload(sectionId, PDF, () => {});
		await sent().deliver(lecturer.cookie);

		await discardUpload(sectionId, (await task.result)!.id);

		expect(await count('files')).toBe(0);
	});

	it('logs a refusal instead of throwing it', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});

		await expect(discardUpload(sectionId, crypto.randomUUID())).resolves.toBeUndefined();

		expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: 'file_not_found' }));
	});
});

describe('chosenFileProblem', () => {
	const maximum = MAXIMUM_FILE_BYTES.lecturer;

	it.each([
		['materi.PDF', 1, null],
		['materi.docx', maximum, null],
		['materi.pptx', maximum + 1, 'too_large'],
		['materi.pdf', 0, 'empty'],
		['materi.zip', 1, 'unsupported_format'],
		['materi', 1, 'unsupported_format'],
		['   ', 1, 'name_required'],
		['a\\b.pdf', 1, 'name_invalid'],
		[`${'a'.repeat(MAXIMUM_FILE_NAME_LENGTH)}.pdf`, 1, 'name_too_long']
	])('judges %j of %d bytes', (name, size, expected) => {
		expect(chosenFileProblem({ name, size }, maximum)).toBe(expected);
	});
});

describe('uploadProblemOf', () => {
	it.each([
		['length_required', 'length_required'],
		['file_too_large', 'too_large'],
		['file_content_mismatch', 'content_mismatch'],
		['upload_limit_reached', 'daily_limit'],
		['storage_full', 'storage_full'],
		['request_failed', 'too_slow'],
		['network_error', 'network'],
		['unauthenticated', 'session_ended'],
		['section_not_found', 'section_missing'],
		['internal_error', 'unexpected']
	])('names the problem of %s', (code, expected) => {
		const error = new ApiRequestError({ status: 400, code, message: code });

		expect(uploadProblemOf(error)).toBe(expected);
	});

	it.each([
		['name', 'required', 'name_required'],
		['name', 'too_long', 'name_too_long'],
		['name', 'invalid', 'name_invalid'],
		['name', 'unsupported_format', 'unsupported_format'],
		['body', 'required', 'empty'],
		['name', 'new_rule', 'unexpected']
	])('reads the refused field %s: %s', (field, code, expected) => {
		const error = new ApiRequestError({
			status: 422,
			code: 'validation_failed',
			message: 'invalid',
			fields: [{ field, code }]
		});

		expect(uploadProblemOf(error)).toBe(expected);
	});

	it('logs an error that did not come from the API', () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});

		expect(uploadProblemOf(new TypeError('boom'))).toBe('unexpected');
		expect(log).toHaveBeenCalled();
	});

	it('offers a retry only when sending the same file again can work', () => {
		expect(isWorthRetrying('network')).toBe(true);
		expect(isWorthRetrying('too_slow')).toBe(true);
		expect(isWorthRetrying('content_mismatch')).toBe(false);
		expect(isWorthRetrying('daily_limit')).toBe(false);
	});
});

describe('titleFromFileName', () => {
	it.each([
		['Pengantar Logika.pdf', 'Pengantar Logika'],
		['bab.1.ringkasan.docx', 'bab.1.ringkasan'],
		['  Silsilah .pptx', 'Silsilah']
	])('drops the extension of %j', (name, title) => {
		expect(titleFromFileName(name)).toBe(title);
	});

	it('cuts a long name to the longest title', () => {
		const name = `${'a'.repeat(MAXIMUM_TITLE_LENGTH + 1)}.pdf`;

		expect(titleFromFileName(name)).toHaveLength(MAXIMUM_TITLE_LENGTH);
	});
});
