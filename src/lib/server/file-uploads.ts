import { env } from 'cloudflare:workers';
import { and, eq, sql } from 'drizzle-orm';
import {
	fileFormatOf,
	fileNameProblem,
	MAXIMUM_FILE_BYTES,
	STORAGE_LIMIT_BYTES,
	STUDENT_UPLOADS_PER_DAY,
	type FileFormat
} from '#lib/file-rules.ts';
import {
	ApiError,
	apiErrorForStatus,
	HTTP_STATUS,
	validationFailed,
	type ApiErrorField
} from '#lib/server/api-error.ts';
import type { SessionUser } from '#lib/server/auth.ts';
import { files, fileUploadCounts } from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import type { UserRole } from '#lib/server/db/schema.ts';
import { fileNotFound } from '#lib/server/file-access.ts';
import {
	discardUpload,
	isAttachableBy,
	purgeExpiredFiles,
	purgeFiles,
	USED_BYTES,
	type FileView
} from '#lib/server/file-store.ts';
import { wibDateOf } from '#lib/wib-time.ts';

type Upload = Omit<FileView, 'id'>;

export const UPLOAD_DEADLINE_MS = 60 * 60 * 1000;

const WHOLE_NUMBER = /^\d+$/;
const CHECKED_BYTES = 1024;
const PDF_SIGNATURE = '%PDF-';
const OLE_SIGNATURE = '\u00d0\u00cf\u0011\u00e0\u00a1\u00b1\u001a\u00e1';
const ZIP_SIGNATURE = 'PK\u0003\u0004';
const HAS_SIGNATURE: Record<FileFormat, (start: string) => boolean> = {
	pdf: (start) => start.includes(PDF_SIGNATURE),
	ppt: (start) => start.startsWith(OLE_SIGNATURE),
	doc: (start) => start.startsWith(OLE_SIGNATURE),
	pptx: (start) => start.startsWith(ZIP_SIGNATURE),
	docx: (start) => start.startsWith(ZIP_SIGNATURE)
};

function declaredSize(headers: Headers, role: UserRole): number {
	const length = headers.get('content-length') ?? '';
	if (!WHOLE_NUMBER.test(length)) throw apiErrorForStatus(HTTP_STATUS.LENGTH_REQUIRED);
	const sizeBytes = Number(length);
	if (sizeBytes > MAXIMUM_FILE_BYTES[role]) {
		throw new ApiError({
			status: HTTP_STATUS.PAYLOAD_TOO_LARGE,
			code: 'file_too_large',
			message: 'File is larger than this account may upload'
		});
	}
	return sizeBytes;
}

function readUpload(request: Request, url: URL, role: UserRole): Upload {
	const sizeBytes = declaredSize(request.headers, role);
	const name = (url.searchParams.get('name') ?? '').trim();
	const format = fileFormatOf(name);
	const nameProblem = fileNameProblem(name);
	const fields: ApiErrorField[] = [];
	if (nameProblem) fields.push({ field: 'name', code: nameProblem });
	if (sizeBytes === 0) fields.push({ field: 'body', code: 'required' });
	if (!format || fields.length > 0) throw validationFailed(fields);
	return { name, format, sizeBytes };
}

function refusal(isLimitReached: boolean): ApiError {
	if (isLimitReached) {
		return new ApiError({
			status: HTTP_STATUS.TOO_MANY_REQUESTS,
			code: 'upload_limit_reached',
			message: 'This account has used all uploads of today'
		});
	}
	return new ApiError({
		status: HTTP_STATUS.CONFLICT,
		code: 'storage_full',
		message: 'File storage has no room for this file'
	});
}

async function reserveSpace(user: SessionUser, upload: Upload, now: Date): Promise<string> {
	const db = getDb();
	const id = crypto.randomUUID();
	const day = wibDateOf(now);
	const { name, format, sizeBytes } = upload;
	const uploadsOfDay = db
		.select({ uploads: fileUploadCounts.uploads })
		.from(fileUploadCounts)
		.where(and(eq(fileUploadCounts.userId, user.id), eq(fileUploadCounts.day, day)));
	const hasRoom = sql`${USED_BYTES} + ${sizeBytes} <= ${STORAGE_LIMIT_BYTES}`;
	const isUnderDailyLimit = sql`coalesce(${uploadsOfDay}, 0) < ${STUDENT_UPLOADS_PER_DAY}`;
	const isWithinLimits = and(hasRoom, user.role === 'student' ? isUnderDailyLimit : undefined);
	const [reserved, , [usage]] = await db.batch([
		db
			.insert(files)
			.select(
				sql`select ${id}, ${name}, ${format}, ${sizeBytes}, 'reserved', ${user.id}, ${now.getTime()} where ${isWithinLimits}`
			)
			.returning({ id: files.id }),
		db
			.insert(fileUploadCounts)
			.select(
				sql`select ${user.id}, ${day}, 1 where exists (select 1 from ${files} where ${files.id} = ${id})`
			)
			.onConflictDoUpdate({
				target: [fileUploadCounts.userId, fileUploadCounts.day],
				set: { uploads: sql`${fileUploadCounts.uploads} + 1` }
			}),
		uploadsOfDay
	]);
	if (reserved.length > 0) return id;
	throw refusal(user.role === 'student' && (usage?.uploads ?? 0) >= STUDENT_UPLOADS_PER_DAY);
}

async function orDiscard<T>(fileId: string, step: () => Promise<T>): Promise<T> {
	try {
		return await step();
	} catch (error) {
		await discardUpload(fileId);
		throw error;
	}
}

async function isPutInTime(fileId: string, request: Request): Promise<boolean> {
	const body = import.meta.env.DEV ? await request.arrayBuffer() : request.body;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<false>((resolve) => {
		timer = setTimeout(() => resolve(false), UPLOAD_DEADLINE_MS);
	});
	try {
		return await Promise.race([env.FILES.put(fileId, body).then(() => true), deadline]);
	} finally {
		clearTimeout(timer);
	}
}

async function assertStoredContent(fileId: string, upload: Upload): Promise<void> {
	const object = await env.FILES.get(fileId, { range: { offset: 0, length: CHECKED_BYTES } });
	const bytes = new Uint8Array((await object?.arrayBuffer()) ?? []);
	const start = String.fromCharCode(...bytes);
	if (object?.size !== upload.sizeBytes) {
		throw new Error(`R2 stored ${object?.size ?? 0} of ${upload.sizeBytes} bytes`);
	}
	if (HAS_SIGNATURE[upload.format](start)) return;
	throw new ApiError({
		status: HTTP_STATUS.UNPROCESSABLE_CONTENT,
		code: 'file_content_mismatch',
		message: 'File content does not match its extension'
	});
}

async function markStored(fileId: string): Promise<void> {
	const stored = await getDb()
		.update(files)
		.set({ state: 'stored' })
		.where(and(eq(files.id, fileId), eq(files.state, 'reserved')))
		.returning({ id: files.id });
	if (stored.length === 0) throw new Error('The reservation of this upload is gone');
}

export async function receiveFile(
	user: SessionUser,
	request: Request,
	url: URL
): Promise<FileView> {
	const upload = readUpload(request, url, user.role);
	const now = new Date();
	await purgeExpiredFiles(now);
	const id = await reserveSpace(user, upload, now);
	const isInTime = await orDiscard(id, () => isPutInTime(id, request));
	if (!isInTime) throw apiErrorForStatus(HTTP_STATUS.REQUEST_TIMEOUT);
	await orDiscard(id, async () => {
		await assertStoredContent(id, upload);
		await markStored(id);
	});
	return { id, ...upload };
}

export async function deleteUnusedFile({ id }: SessionUser, fileId: string): Promise<void> {
	const deleted = await getDb()
		.update(files)
		.set({ state: 'deleting' })
		.where(and(eq(files.id, fileId), isAttachableBy(id)))
		.returning({ id: files.id });
	if (deleted.length === 0) throw fileNotFound();
	await purgeFiles([fileId]);
}
