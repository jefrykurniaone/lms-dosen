import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { PDFPageProxy } from 'pdfjs-dist';
import { ApiRequestError } from '#lib/api-client.ts';
import { CONTENT_TYPES } from '#lib/file-rules.ts';

export type PdfProblem =
	'missing' | 'not_pdf' | 'password' | 'damaged' | 'unsupported' | 'failed' | 'signed_out';

export type FetchedFile = { name: string | null; data: ArrayBuffer | null };

const NO_RESPONSE = 0;
const UNAUTHENTICATED = 401;
const NOT_FOUND = 404;
const ENCODED_NAME = /filename\*=UTF-8''([^;]+)/iu;

const PROBLEMS_BY_STATUS: Partial<Record<number, PdfProblem>> = {
	[UNAUTHENTICATED]: 'signed_out',
	[NOT_FOUND]: 'missing'
};
const PROBLEMS_BY_EXCEPTION: Partial<Record<string, PdfProblem>> = {
	PasswordException: 'password',
	InvalidPDFException: 'damaged'
};

const ASSETS = import.meta.glob<string>(
	[
		'/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}',
		'/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm'
	],
	{ query: '?url', import: 'default', eager: true }
);

class BundledAssets {
	async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
		const [, url] = Object.entries(ASSETS).find(([path]) => path.endsWith(`/${filename}`)) ?? [];
		if (!url) throw new Error(`pdf.js asset ${filename} is not part of the build`);
		const response = await fetch(url);
		if (!response.ok) throw new Error(`pdf.js asset ${url} answered ${response.status}`);
		return new Uint8Array(await response.arrayBuffer());
	}
}

function loadLibrary() {
	return import('pdfjs-dist/legacy/build/pdf.mjs');
}

function nameIn(disposition: string | null): string | null {
	const encoded = ENCODED_NAME.exec(disposition ?? '')?.[1];
	return encoded ? decodeURIComponent(encoded) : null;
}

function requestFailure(path: string, status: number, cause?: unknown): ApiRequestError {
	return new ApiRequestError({
		status,
		code: status === NO_RESPONSE ? 'network_error' : 'request_failed',
		message: `GET ${path} did not deliver the file (status ${status})`,
		cause
	});
}

export async function fetchFile(path: string, signal: AbortSignal): Promise<FetchedFile> {
	let response: Response;
	try {
		response = await fetch(path, { signal });
	} catch (cause) {
		throw requestFailure(path, NO_RESPONSE, cause);
	}
	if (!response.ok) throw requestFailure(path, response.status);

	const name = nameIn(response.headers.get('content-disposition'));
	if (response.headers.get('content-type') !== CONTENT_TYPES.pdf) {
		await response.body?.cancel();
		return { name, data: null };
	}
	try {
		return { name, data: await response.arrayBuffer() };
	} catch (cause) {
		throw requestFailure(path, NO_RESPONSE, cause);
	}
}

export async function openPages(data: ArrayBuffer, signal: AbortSignal): Promise<PDFPageProxy[]> {
	const { getDocument, GlobalWorkerOptions } = await loadLibrary();
	signal.throwIfAborted();
	GlobalWorkerOptions.workerSrc = workerUrl;
	const task = getDocument({
		data: new Uint8Array(data),
		useSystemFonts: false,
		useWorkerFetch: false,
		BinaryDataFactory: BundledAssets
	});
	signal.addEventListener('abort', () => void task.destroy(), { once: true });
	const pdf = await task.promise;
	return Promise.all(Array.from({ length: pdf.numPages }, (_, index) => pdf.getPage(index + 1)));
}

export async function writeText(
	page: PDFPageProxy,
	container: HTMLElement,
	signal: AbortSignal
): Promise<void> {
	const { TextLayer } = await loadLibrary();
	if (signal.aborted) return;
	const layer = new TextLayer({
		textContentSource: page.streamTextContent(),
		container,
		viewport: page.getViewport({ scale: 1 })
	});
	signal.addEventListener('abort', () => layer.cancel(), { once: true });
	await layer.render();
}

export function problemOf(error: unknown): PdfProblem {
	if (error instanceof ApiRequestError) return PROBLEMS_BY_STATUS[error.status] ?? 'failed';
	const name = error instanceof Error ? error.name : '';
	return PROBLEMS_BY_EXCEPTION[name] ?? 'unsupported';
}
