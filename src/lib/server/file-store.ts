import { env } from 'cloudflare:workers';
import {
	and,
	asc,
	eq,
	inArray,
	lt,
	sql,
	type Placeholder,
	type SQL,
	type SQLWrapper
} from 'drizzle-orm';
import { BACKUP_RESERVE_BYTES, type FileFormat } from '#lib/file-rules.ts';
import { describeError } from '#lib/server/api-error.ts';
import { files } from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { compileQuery, valueFor } from '#lib/server/db/compiled-query.ts';

export type FileView = { id: string; name: string; format: FileFormat; sizeBytes: number };

export type FileIds = readonly string[] | SQLWrapper;

export const UNUSED_FILE_TTL_MS = 24 * 60 * 60 * 1000;

const FILES_PER_CLEANUP = 20;
const KEYS_PER_R2_DELETE = 1000;
const IDS_PER_LOG = 5;
const DELETING = 'deleting';

export const FILE_VIEW = {
	id: files.id,
	name: files.name,
	format: files.format,
	sizeBytes: files.sizeBytes
};

export const USED_BYTES: SQL<number> = sql`((select coalesce(sum(${files.sizeBytes}), 0) from ${files}) + ${BACKUP_RESERVE_BYTES})`;

export async function readUsedBytes(): Promise<number> {
	const { usedBytes } = await getDb().get<{ usedBytes: number }>(
		sql`select ${USED_BYTES} as "usedBytes"`
	);
	return usedBytes;
}

function isListedIn(json: string | Placeholder): SQL {
	return sql`${files.id} in (select value from json_each(${json}))`;
}

function isAmong(fileIds: FileIds): SQL {
	if (!Array.isArray(fileIds)) return inArray(files.id, fileIds as SQLWrapper);
	return isListedIn(JSON.stringify(fileIds));
}

export function isAttachableBy(uploaderId: string): SQL {
	return sql`(${files.state} = 'stored' and ${files.uploadedBy} = ${uploaderId})`;
}

export function areAllAttachable(fileIds: readonly string[], uploaderId: string): SQL {
	return sql`(select count(*) from ${files} where ${isAmong(fileIds)} and ${isAttachableBy(uploaderId)}) = ${fileIds.length}`;
}

export function attachFiles(fileIds: readonly string[], uploaderId: string, condition?: SQL) {
	return getDb()
		.update(files)
		.set({ state: 'attached' })
		.where(and(isAmong(fileIds), isAttachableBy(uploaderId), condition))
		.returning({ id: files.id });
}

export function releaseFiles(fileIds: FileIds, condition?: SQL) {
	return getDb()
		.update(files)
		.set({ state: DELETING })
		.where(and(isAmong(fileIds), eq(files.state, 'attached'), condition))
		.returning({ id: files.id });
}

const expireUnusedFiles = compileQuery(() => {
	const db = getDb();
	const expired = db
		.select({ id: files.id })
		.from(files)
		.where(
			and(
				inArray(files.state, ['reserved', 'stored']),
				lt(files.createdAt, valueFor(files.createdAt, 'expiredBefore'))
			)
		)
		.orderBy(asc(files.createdAt))
		.limit(FILES_PER_CLEANUP);
	return db.update(files).set({ state: DELETING }).where(inArray(files.id, expired));
});

const filesToRemove = compileQuery(() =>
	getDb()
		.select({ id: files.id })
		.from(files)
		.where(eq(files.state, DELETING))
		.limit(FILES_PER_CLEANUP)
);

const deleteRemoved = compileQuery(() =>
	getDb()
		.delete(files)
		.where(and(isListedIn(sql.placeholder('fileIds')), eq(files.state, DELETING)))
);

const markDiscarded = compileQuery(() =>
	getDb()
		.update(files)
		.set({ state: DELETING })
		.where(and(eq(files.id, sql.placeholder('fileId')), eq(files.state, 'reserved')))
);

type Involve = (fileIds: readonly string[]) => void;

async function logFailure(cleanUp: (involve: Involve) => Promise<void>): Promise<void> {
	let involved: readonly string[] = [];
	try {
		await cleanUp((fileIds) => (involved = fileIds));
	} catch (error) {
		console.error({
			message: 'File cleanup failed',
			fileCount: involved.length,
			fileIds: involved.slice(0, IDS_PER_LOG),
			error: describeError(error)
		});
	}
}

async function removeFiles(fileIds: string[]): Promise<void> {
	for (let start = 0; start < fileIds.length; start += KEYS_PER_R2_DELETE) {
		const keys = fileIds.slice(start, start + KEYS_PER_R2_DELETE);
		await env.FILES.delete(keys);
		await deleteRemoved.execute({ fileIds: JSON.stringify(keys) });
	}
}

export function purgeFiles(fileIds: readonly string[]): Promise<void> {
	return logFailure(async (involve) => {
		involve(fileIds);
		const released = await getDb()
			.select({ id: files.id })
			.from(files)
			.where(and(isAmong(fileIds), eq(files.state, DELETING)));
		await removeFiles(released.map(({ id }) => id));
	});
}

export function purgeExpiredFiles(now: Date): Promise<void> {
	return logFailure(async (involve) => {
		const [, waiting] = await env.DB.batch<{ id: string }>([
			expireUnusedFiles.bind({ expiredBefore: new Date(now.getTime() - UNUSED_FILE_TTL_MS) }),
			filesToRemove.bind({})
		]);
		const fileIds = (waiting?.results ?? []).map(({ id }) => id);
		involve(fileIds);
		await removeFiles(fileIds);
	});
}

export function discardUpload(fileId: string): Promise<void> {
	return logFailure(async (involve) => {
		involve([fileId]);
		await markDiscarded.execute({ fileId });
		await removeFiles([fileId]);
	});
}
