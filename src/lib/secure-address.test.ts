import { describe, expect, it } from 'vitest';
import { secureAddress } from '#lib/secure-address.ts';

describe('secureAddress', () => {
	it.each([
		['http://lms.example/', 'https://lms.example/'],
		['http://lms.example/login?next=%2F#top', 'https://lms.example/login?next=%2F#top'],
		['http://lms.example/setup#sample%2Ftoken_-=', 'https://lms.example/setup#sample%2Ftoken_-='],
		['http://lms.example:8080/login', 'https://lms.example:8080/login'],
		['http://localhost.example.com/', 'https://localhost.example.com/'],
		['http://127.0.0.1.example.com/', 'https://127.0.0.1.example.com/'],
		['http://192.168.1.10/', 'https://192.168.1.10/'],
		['http://[::1]:5173/', 'https://[::1]:5173/']
	])('moves %s to %s', (current, target) => {
		expect(secureAddress(current)).toBe(target);
	});

	it.each([
		'http://localhost/',
		'http://localhost:5173/setup#token',
		'http://127.0.0.1/',
		'http://127.0.0.1:4173/login',
		'https://lms.example/login#token',
		'https://localhost/'
	])('leaves %s where it is', (current) => {
		expect(secureAddress(current)).toBeUndefined();
	});
});
