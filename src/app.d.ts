import type { ApiError } from '#lib/server/api-error.ts';

declare global {
	namespace App {
		interface Locals {
			apiError?: ApiError;
		}
	}

	namespace Cloudflare {
		interface Env {
			TEST_MIGRATIONS: import('cloudflare:test').D1Migration[];
		}
	}
}

export {};
