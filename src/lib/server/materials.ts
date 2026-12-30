import { asc, eq, sql, type SQL } from 'drizzle-orm';
import { MAXIMUM_TITLE_LENGTH } from '#lib/file-upload.ts';
import { validationFailed, type ApiErrorField } from '#lib/server/api-error.ts';
import { nameKey } from '#lib/server/catalog.ts';
import { files, materials } from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { areAllAttachable, attachFiles, FILE_VIEW, type FileView } from '#lib/server/file-store.ts';

export type MaterialView = { id: string; title: string; createdAt: string; file: FileView };

export type MaterialInput = { title: string; fileId: string };

const TITLE_FIELD = 'title';
export const FILE_FIELD = 'fileId';

const MATERIAL_ROW = {
	id: materials.id,
	title: materials.title,
	createdAt: materials.createdAt,
	file: FILE_VIEW
};

export function titleProblem(title: unknown): ApiErrorField[] {
	if (typeof title !== 'string' || nameKey(title) === '') {
		return [{ field: TITLE_FIELD, code: 'required' }];
	}
	const isTooLong = title.trim().length > MAXIMUM_TITLE_LENGTH;
	return isTooLong ? [{ field: TITLE_FIELD, code: 'too_long' }] : [];
}

export function isFileNamed(fileId: unknown): boolean {
	return typeof fileId === 'string' && fileId !== '';
}

export function readMaterialInput(body: unknown): MaterialInput {
	const { title, fileId } = (body ?? {}) as Record<string, unknown>;
	const fields = titleProblem(title);
	if (!isFileNamed(fileId)) fields.push({ field: FILE_FIELD, code: 'required' });
	if (fields.length > 0) throw validationFailed(fields);
	return { title: (title as string).trim(), fileId: fileId as string };
}

export async function materialsWhere(condition: SQL): Promise<MaterialView[]> {
	const rows = await getDb()
		.select(MATERIAL_ROW)
		.from(materials)
		.innerJoin(files, eq(files.id, materials.fileId))
		.where(condition)
		.orderBy(asc(materials.position));
	return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

export function listMaterials(sectionId: string): Promise<MaterialView[]> {
	return materialsWhere(eq(materials.sectionId, sectionId));
}

export async function createMaterial(
	uploaderId: string,
	sectionId: string,
	{ title, fileId }: MaterialInput
): Promise<MaterialView> {
	const db = getDb();
	const id = crypto.randomUUID();
	const now = Date.now();
	const nextPosition = sql`(select coalesce(max(${materials.position}), -1) + 1 from ${materials} where ${materials.sectionId} = ${sectionId})`;
	const [inserted] = await db.batch([
		db
			.insert(materials)
			.select(
				sql`select ${id}, ${sectionId}, ${title}, ${nextPosition}, ${fileId}, ${now}, ${now} where ${areAllAttachable([fileId], uploaderId)}`
			)
			.returning({ id: materials.id }),
		attachFiles([fileId], uploaderId)
	]);
	if (inserted.length === 0) throw validationFailed([{ field: FILE_FIELD, code: 'unavailable' }]);
	const [material] = await materialsWhere(eq(materials.id, id));
	if (!material) throw new Error(`Material ${id} of section ${sectionId} is gone after its insert`);
	return material;
}
