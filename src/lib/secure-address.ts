const HOSTS_ALLOWED_OVER_HTTP = new Set(['localhost', '127.0.0.1']);

export function secureAddress(current: string): string | undefined {
	const address = new URL(current);
	if (address.protocol !== 'http:' || HOSTS_ALLOWED_OVER_HTTP.has(address.hostname)) {
		return undefined;
	}
	address.protocol = 'https:';
	return address.href;
}
