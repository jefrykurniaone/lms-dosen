import { env } from 'cloudflare:workers';
import { and, eq, exists, or, sql, type SQL } from 'drizzle-orm';
import { CONTENT_TYPES } from '#lib/file-rules.ts';
import { openSection } from '#lib/server/access.ts';
import { ApiError, HTTP_STATUS } from '#lib/server/api-error.ts';
import {
	assignmentAttachments,
	assignmentGroupMembers,
	assignments,
	files,
	materials,
	submissionItems,
	submissions
} from '#lib/server/db/coursework-schema.ts';
import { getDb } from '#lib/server/db/client.ts';
import { compileQuery, type CompiledQuery } from '#lib/server/db/compiled-query.ts';
import type { UserRole } from '#lib/server/db/schema.ts';
import { FILE_VIEW, type FileView } from '#lib/server/file-store.ts';

const FOUND = { found: sql`1` };
const FILE_ID = sql.placeholder('fileId');
const SECTION_ID = sql.placeholder('sectionId');
const READER_ID = sql.placeholder('readerId');
const UNSAFE_IN_QUOTED_NAME = /[^\x20-\x7e]|["%\\]/gu;
const LEFT_BARE_BY_ENCODE_URI = /['()*]/g;
const HEXADECIMAL = 16;

export function fileNotFound(): ApiError {
	return new ApiError({
		status: HTTP_STATUS.NOT_FOUND,
		code: 'file_not_found',
		message: 'File does not exist or is not open to this account'
	});
}

function isMaterialOfSection(): SQL {
	return exists(
		getDb()
			.select(FOUND)
			.from(materials)
			.where(and(eq(materials.fileId, files.id), eq(materials.sectionId, SECTION_ID)))
	);
}

function isAttachmentInSection(): SQL {
	return exists(
		getDb()
			.select(FOUND)
			.from(assignmentAttachments)
			.innerJoin(assignments, eq(assignments.id, assignmentAttachments.assignmentId))
			.where(and(eq(assignmentAttachments.fileId, files.id), eq(assignments.sectionId, SECTION_ID)))
	);
}

function isSubmittedForReader(): SQL | undefined {
	const isCurrentMember = exists(
		getDb()
			.select(FOUND)
			.from(assignmentGroupMembers)
			.where(
				and(
					eq(assignmentGroupMembers.assignmentId, submissions.assignmentId),
					eq(assignmentGroupMembers.groupId, submissions.groupId),
					eq(assignmentGroupMembers.studentId, READER_ID)
				)
			)
	);
	return or(eq(submissions.studentId, READER_ID), isCurrentMember);
}

function isSubmissionInSection(role: UserRole): SQL {
	const isReader = role === 'lecturer' ? undefined : isSubmittedForReader();
	return exists(
		getDb()
			.select(FOUND)
			.from(submissionItems)
			.innerJoin(submissions, eq(submissions.id, submissionItems.submissionId))
			.innerJoin(assignments, eq(assignments.id, submissions.assignmentId))
			.where(
				and(eq(submissionItems.fileId, files.id), eq(assignments.sectionId, SECTION_ID), isReader)
			)
	);
}

function fileOpenTo(role: UserRole): CompiledQuery<FileView[]> {
	return compileQuery(() => {
		const isUsedForReader = or(
			isMaterialOfSection(),
			isAttachmentInSection(),
			isSubmissionInSection(role)
		);
		return getDb()
			.select(FILE_VIEW)
			.from(files)
			.where(and(eq(files.id, FILE_ID), eq(files.state, 'attached'), isUsedForReader));
	});
}

const FILE_OPEN_TO: Record<UserRole, CompiledQuery<FileView[]>> = {
	lecturer: fileOpenTo('lecturer'),
	student: fileOpenTo('student')
};

export async function openFile(
	headers: Headers,
	sectionId: string,
	fileId: string
): Promise<FileView> {
	const { user, section } = await openSection(headers, sectionId);
	const [file] = await FILE_OPEN_TO[user.role].execute({
		fileId,
		sectionId: section.id,
		readerId: user.id
	});
	if (!file) throw fileNotFound();
	return file;
}

function dispositionOf(name: string): string {
	const plain = name.replace(UNSAFE_IN_QUOTED_NAME, '_');
	const encoded = encodeURIComponent(name).replace(
		LEFT_BARE_BY_ENCODE_URI,
		(character) => `%${character.charCodeAt(0).toString(HEXADECIMAL).toUpperCase()}`
	);
	return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

export async function fileResponse({ id, name, format }: FileView): Promise<Response> {
	const object = await env.FILES.get(id);
	if (!object) {
		throw new ApiError({
			status: HTTP_STATUS.NOT_FOUND,
			code: 'file_missing',
			message: 'File is no longer stored'
		});
	}
	return new Response(object.body, {
		headers: {
			'content-type': CONTENT_TYPES[format],
			'content-length': String(object.size),
			'content-disposition': dispositionOf(name),
			'cache-control': 'private, no-store',
			'x-content-type-options': 'nosniff'
		}
	});
}
