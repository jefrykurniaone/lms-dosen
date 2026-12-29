const VALID_USERNAME = /^[a-z0-9._-]{3,30}$/;

export function normalizeUsername(username: string): string {
	return username.trim().toLowerCase();
}

export function isValidUsername(username: string): boolean {
	return VALID_USERNAME.test(username);
}
