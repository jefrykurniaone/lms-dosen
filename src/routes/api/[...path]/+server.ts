import { apiErrorForStatus } from '#lib/server/api-error.ts';
import type { RequestHandler } from './$types';

const NOT_FOUND = 404;

export const fallback: RequestHandler = () => {
	throw apiErrorForStatus(NOT_FOUND);
};
