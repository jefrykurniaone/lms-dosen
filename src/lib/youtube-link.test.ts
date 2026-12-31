import { describe, expect, it } from 'vitest';
import { youtubeLinkOf } from '#lib/youtube-link.ts';

describe('youtubeLinkOf', () => {
	it.each([
		['https://youtube.com/watch?v=abc', 'https://youtube.com/watch?v=abc'],
		['https://www.youtube.com/watch?v=abc&t=5s', 'https://www.youtube.com/watch?v=abc&t=5s'],
		['https://m.youtube.com/shorts/abc', 'https://m.youtube.com/shorts/abc'],
		['https://youtu.be/abc?si=x', 'https://youtu.be/abc?si=x'],
		['  HTTPS://YouTube.com/watch?v=aBc  ', 'https://youtube.com/watch?v=aBc'],
		['https://youtube.com?v=abc', 'https://youtube.com/?v=abc'],
		['https://youtu.be/a b"<c>', 'https://youtu.be/a%20b%22%3Cc%3E']
	])('accepts %j', (text, address) => {
		expect(youtubeLinkOf(text)).toBe(address);
	});

	it.each([
		'',
		'abc',
		'youtube.com/watch?v=abc',
		'//youtube.com/watch?v=abc',
		'http://youtube.com/watch?v=abc',
		'ftp://youtube.com/watch?v=abc',
		'javascript:alert(1)//https://youtube.com/',
		'https://vimeo.com/123',
		'https://youtube.com.contoh.id/watch?v=abc',
		'https://contoh.id/https://youtube.com/',
		'https://contohyoutube.com/watch?v=abc',
		'https://music.youtube.com/watch?v=abc',
		'https://www.youtu.be/abc',
		'https://youtube.com@contoh.id/watch?v=abc',
		'https://nama@youtube.com/watch?v=abc',
		'https://nama:sandi@youtube.com/watch?v=abc',
		'https://youtube.com:8443/watch?v=abc',
		'https://youtube.com:443/watch?v=abc',
		'https://youtube.com\\@contoh.id/',
		'https:\\\\youtube.com/watch',
		'https:/youtube.com/watch',
		'https://youtube.com\t.contoh.id/',
		'https://youtube.com%2econtoh.id/',
		'https://youtube.com./watch?v=abc',
		`https://youtube.com/${'a'.repeat(2000)}`
	])('refuses %j', (text) => {
		expect(youtubeLinkOf(text)).toBeNull();
	});
});
