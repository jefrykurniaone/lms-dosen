import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

describe('GET /api/health', () => {
	it('answers 200 after reading D1', async () => {
		const response = await exports.default!.fetch('https://lms.example/api/health');

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: 'ok' });
	});
});

describe('test database', () => {
	it.each(['first', 'second'])('starts the %s test without earlier data', async () => {
		await env.DB.exec('CREATE TABLE leftover (id INTEGER PRIMARY KEY)');
		await env.DB.exec('INSERT INTO leftover (id) VALUES (1)');

		expect(await env.DB.prepare('SELECT count(*) AS total FROM leftover').first('total')).toBe(1);
	});
});
