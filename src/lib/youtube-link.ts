const YOUTUBE_ADDRESS = /^https:\/\/(?:(?:www\.|m\.)?youtube\.com|youtu\.be)(?:[/?#]|$)/i;
const MAXIMUM_LINK_LENGTH = 2000;

export function youtubeLinkOf(text: string): string | null {
	const address = text.trim();
	if (address.length > MAXIMUM_LINK_LENGTH || !YOUTUBE_ADDRESS.test(address)) return null;
	return new URL(address).href;
}
