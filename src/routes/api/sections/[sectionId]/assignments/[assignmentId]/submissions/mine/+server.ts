import { openSection } from '#lib/server/access.ts';
import { apiErrorForStatus, HTTP_STATUS, readJson } from '#lib/server/api-error.ts';
import { assertSameOrigin } from '#lib/server/auth.ts';
import { ownSubmissionOf, readSubmission, readSubmissionInput } from '#lib/server/submissions.ts';
import { submit } from '#lib/server/submission-writes.ts';
import type { RequestHandler } from './$types';

type Params = { sectionId: string; assignmentId: string };

async function openAsStudent({ headers }: Request, { sectionId, assignmentId }: Params) {
	const { user, section } = await openSection(headers, sectionId);
	if (user.role !== 'student') throw apiErrorForStatus(HTTP_STATUS.FORBIDDEN);
	return { studentId: user.id, target: { sectionId: section.id, assignmentId } };
}

export const GET: RequestHandler = async ({ request, params }) => {
	const { target, studentId } = await openAsStudent(request, params);
	const record = await readSubmission(target, studentId);
	return Response.json(ownSubmissionOf(record, new Date()));
};

export const PUT: RequestHandler = async ({ request, url, params }) => {
	assertSameOrigin(request, url);
	const { target, studentId } = await openAsStudent(request, params);
	const input = readSubmissionInput(await readJson(request));
	const receivedAt = new Date();
	const record = await submit({ target, studentId, receivedAt }, input);
	return Response.json(ownSubmissionOf(record, receivedAt));
};
