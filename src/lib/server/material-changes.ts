import { and, eq, exists, sql, type SQL } from 'drizzle-orm';
import {
	ApiError,
	HTTP_STATUS,
	validationFailed,
	type ApiErrorField
} from '#lib/server/api-error.ts';
import { materials } from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { areAllAttachable, attachFiles, purgeFiles, releaseFiles } from '#lib/server/file-store.ts';
import {
	FILE_FIELD,
	isFileNamed,
	listMaterials,
	materialsWhere,
	titleProblem,
	type MaterialView
} from '#lib/server/materials.ts';

export type MaterialChange = { title?: string; fileId?: string };

const ORDER_FIELD = 'materialIds';

function materialNotFound(): ApiError {
	return new ApiError({
		status: HTTP_STATUS.NOT_FOUND,
		code: 'material_not_found',
		message: 'This section has no such material'
	});
}

function materialListChanged(): ApiError {
	return new ApiError({
		status: HTTP_STATUS.CONFLICT,
		code: 'material_list_changed',
		message: 'The sent ids are not the materials of this section'
	});
}

export function readMaterialChange(body: unknown): MaterialChange {
	const { title, fileId } = (body ?? {}) as Record<string, unknown>;
	const fields: ApiErrorField[] = title === undefined ? [] : titleProblem(title);
	if (fileId !== undefined && !isFileNamed(fileId)) {
		fields.push({ field: FILE_FIELD, code: 'required' });
	}
	if (fields.length > 0) throw validationFailed(fields);
	return {
		title: (title as string | undefined)?.trim(),
		fileId: fileId as string | undefined
	};
}

export function readMaterialOrder(body: unknown): string[] {
	const { materialIds } = (body ?? {}) as Record<string, unknown>;
	const isIdList = Array.isArray(materialIds) && materialIds.every((id) => typeof id === 'string');
	if (!isIdList) throw validationFailed([{ field: ORDER_FIELD, code: 'invalid' }]);
	return materialIds;
}

function isMaterialOf(sectionId: string, materialId: string): SQL {
	return sql`(${eq(materials.id, materialId)} and ${eq(materials.sectionId, sectionId)})`;
}

function fileOf(condition: SQL) {
	return getDb().select({ fileId: materials.fileId }).from(materials).where(condition);
}

async function replaceFile(
	uploaderId: string,
	isThisMaterial: SQL,
	{ title, fileId }: MaterialChange & { fileId: string }
): Promise<boolean> {
	const db = getDb();
	const isNewFileFree = areAllAttachable([fileId], uploaderId);
	const isShowingNewFile = exists(fileOf(and(isThisMaterial, eq(materials.fileId, fileId))!));
	const [released, changed] = await db.batch([
		releaseFiles(fileOf(isThisMaterial), isNewFileFree),
		db
			.update(materials)
			.set({ title, fileId, updatedAt: new Date() })
			.where(and(isThisMaterial, isNewFileFree))
			.returning({ id: materials.id }),
		attachFiles([fileId], uploaderId, isShowingNewFile)
	]);
	await purgeFiles(released.map(({ id }) => id));
	return changed.length > 0;
}

export async function changeMaterial(
	uploaderId: string,
	sectionId: string,
	materialId: string,
	{ title, fileId }: MaterialChange
): Promise<MaterialView> {
	const isThisMaterial = isMaterialOf(sectionId, materialId);
	let isFileRefused = false;
	if (fileId === undefined) {
		const change = { title, updatedAt: new Date() };
		await getDb().update(materials).set(change).where(isThisMaterial);
	} else {
		isFileRefused = !(await replaceFile(uploaderId, isThisMaterial, { title, fileId }));
	}
	const [material] = await materialsWhere(isThisMaterial);
	if (!material) throw materialNotFound();
	if (isFileRefused) throw validationFailed([{ field: FILE_FIELD, code: 'unavailable' }]);
	return material;
}

export async function deleteMaterial(sectionId: string, materialId: string): Promise<void> {
	const db = getDb();
	const isThisMaterial = isMaterialOf(sectionId, materialId);
	const [released, deleted] = await db.batch([
		releaseFiles(fileOf(isThisMaterial)),
		db.delete(materials).where(isThisMaterial).returning({ id: materials.id })
	]);
	if (deleted.length === 0) throw materialNotFound();
	await purgeFiles(released.map(({ id }) => id));
}

export async function reorderMaterials(
	sectionId: string,
	materialIds: readonly string[]
): Promise<MaterialView[]> {
	const sent = JSON.stringify(materialIds);
	const isInSection = eq(materials.sectionId, sectionId);
	const isSentCount = sql`json_array_length(${sent}) = (select count(*) from ${materials} where ${isInSection})`;
	const isEveryOneSent = sql`not exists (select 1 from ${materials} where ${isInSection} and ${materials.id} not in (select value from json_each(${sent})))`;
	const sentPlace = sql`(select key from json_each(${sent}) where value = ${materials.id})`;
	const written = await getDb()
		.update(materials)
		.set({ position: sentPlace, updatedAt: new Date() })
		.where(and(isInSection, isSentCount, isEveryOneSent))
		.returning({ id: materials.id });
	const listed = await listMaterials(sectionId);
	const isNothingToOrder = materialIds.length === 0 && listed.length === 0;
	if (written.length === 0 && !isNothingToOrder) throw materialListChanged();
	return listed;
}
