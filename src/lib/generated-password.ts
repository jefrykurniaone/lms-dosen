export const GENERATED_PASSWORD_LENGTH = 12;

const UNAMBIGUOUS_CHARACTERS = 'abcdefghjkmnpqrtuvwxyACDEFGHJKLMNPQRTUVWXY34679';
const BYTE_VALUES = 256;
const FIRST_UNEVEN_BYTE = BYTE_VALUES - (BYTE_VALUES % UNAMBIGUOUS_CHARACTERS.length);

export function generatePassword(): string {
	let password = '';
	while (password.length < GENERATED_PASSWORD_LENGTH) {
		const evenBytes = crypto
			.getRandomValues(new Uint8Array(GENERATED_PASSWORD_LENGTH))
			.filter((byte) => byte < FIRST_UNEVEN_BYTE);
		for (const byte of evenBytes) {
			password += UNAMBIGUOUS_CHARACTERS.charAt(byte % UNAMBIGUOUS_CHARACTERS.length);
		}
	}
	return password.slice(0, GENERATED_PASSWORD_LENGTH);
}
