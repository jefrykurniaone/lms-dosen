import type { ClientInit } from '@sveltejs/kit/hooks';
import { secureAddress } from '#lib/secure-address.ts';

export const init: ClientInit = () => {
	const target = secureAddress(location.href);
	if (!target) return;
	location.replace(target);
	return new Promise<never>(() => {});
};
