import type { RequestEvent } from '@sveltejs/kit';
import { ApiError, HTTP_STATUS } from '#lib/server/api-error.ts';
import { lookUpSession } from '#lib/server/auth.ts';

type GatedRequest = Pick<RequestEvent, 'request' | 'route' | 'params'>;

const CATCH_ALL = '[...all]';

const ENDPOINTS_BEFORE_PASSWORD_CHANGE = new Set([
	'GET /api/auth/get-session',
	'POST /api/auth/sign-out',
	'POST /api/password-changes'
]);

function isOpenEndpoint(routeId: string, { request, params }: GatedRequest): boolean {
	const path = routeId.replace(CATCH_ALL, (params as { all?: string }).all ?? '');
	return ENDPOINTS_BEFORE_PASSWORD_CHANGE.has(`${request.method} ${path}`);
}

export async function assertPasswordChanged(event: GatedRequest): Promise<void> {
	const routeId = event.route?.id;
	if (!routeId || isOpenEndpoint(routeId, event)) return;
	const { user } = await lookUpSession(event.request.headers);
	if (user?.mustChangePassword) {
		throw new ApiError({
			status: HTTP_STATUS.FORBIDDEN,
			code: 'password_change_required',
			message: 'The password must be changed before anything else is allowed'
		});
	}
}
