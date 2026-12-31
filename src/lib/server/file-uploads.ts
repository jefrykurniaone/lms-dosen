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
import { compileQuery, valueFor, type CompiledQuery } from '#lib/server/db/compiled-query.ts';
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
type ReservationRow = { id: string; uploads: number };

export const UPLOAD_DEADLINE_MS = 60 * 60 * 1000;

const FILE_ID = sql.placeholder('fileId');
const USER_ID = sql.placeholder('userId');
const DAY = sql.placeholder('day');
const SIZE_BYTES = sql.placeholder('sizeBytes');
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

function selectUploadsOfDay() {
	return getDb()
		.select({ uploads: fileUploadCounts.uploads })
		.from(fileUploadCounts)
		.where(and(eq(fileUploadCounts.userId, USER_ID), eq(fileUploadCounts.day, DAY)));
}

function reservationBy(role: UserRole): CompiledQuery<unknown> {
	return compileQuery(() => {
		const hasRoom = sql`${USED_BYTES} + ${SIZE_BYTES} <= ${STORAGE_LIMIT_BYTES}`;
		const isUnderDailyLimit = sql`coalesce(${selectUploadsOfDay()}, 0) < ${STUDENT_UPLOADS_PER_DAY}`;
		const isWithinLimits = and(hasRoom, role === 'student' ? isUnderDailyLimit : undefined);
		const name = sql.placeholder('name');
		const format = sql.placeholder('format');
		const createdAt = valueFor(files.createdAt, 'createdAt');
		return getDb()
			.insert(files)
			.select(
				sql`select ${FILE_ID}, ${name}, ${format}, ${SIZE_BYTES}, 'reserved', ${USER_ID}, ${createdAt} where ${isWithinLimits}`
			)
			.returning({ id: files.id });
	});
}

const RESERVATION_BY: Record<UserRole, CompiledQuery<unknown>> = {
	lecturer: reservationBy('lecturer'),
	student: reservationBy('student')
};

const countReservation = compileQuery(() =>
	getDb()
		.insert(fileUploadCounts)
		.select(
			sql`select ${USER_ID}, ${DAY}, 1 where exists (select 1 from ${files} where ${files.id} = ${FILE_ID})`
		)
		.onConflictDoUpdate({
			target: [fileUploadCounts.userId, fileUploadCounts.day],
			set: { uploads: sql`${fileUploadCounts.uploads} + 1` }
		})
);

const uploadsOfDay = compileQuery(selectUploadsOfDay);

const markReservedAsStored = compileQuery(() =>
	getDb()
		.update(files)
		.set({ state: 'stored' })
		.where(and(eq(files.id, FILE_ID), eq(files.state, 'reserved')))
		.returning({ id: files.id })
);

async function reserveSpace(user: SessionUser, upload: Upload, now: Date): Promise<string> {
	const fileId = crypto.randomUUID();
	const counted = { fileId, userId: user.id, day: wibDateOf(now) };
	const [reserved, , usage] = await env.DB.batch<ReservationRow>([
		RESERVATION_BY[user.role].bind({ ...upload, ...counted, createdAt: now }),
		countReservation.bind(counted),
		uploadsOfDay.bind(counted)
	]);
	if (reserved?.results.length) return fileId;
	const uploads = usage?.results[0]?.uploads ?? 0;
	throw refusal(user.role === 'student' && uploads >= STUDENT_UPLOADS_PER_DAY);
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
		const stored = object?.size ?? 0;
		throw new Error(`R2 stored ${stored} of ${upload.sizeBytes} bytes for file ${fileId}`);
	}
	if (HAS_SIGNATURE[upload.format](start)) return;
	throw new ApiError({
		status: HTTP_STATUS.UNPROCESSABLE_CONTENT,
		code: 'file_content_mismatch',
		message: 'File content does not match its extension'
	});
}

async function markStored(fileId: string): Promise<void> {
	const stored = await markReservedAsStored.execute({ fileId });
	if (stored.length === 0) throw new Error(`The reservation of file ${fileId} is gone`);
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
