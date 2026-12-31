import { describe, expect, it } from 'vitest';
import { createAccount, createFileRow, send, type TestAccount } from '../../../../test/setup.ts';

const WARNING_BYTES = 7_000_000_000;
const LIMIT_BYTES = 9_000_000_000;
const BACKUP_BYTES = 500_000_000;
const SIZES_BY_STATE = { reserved: 1, stored: 20, attached: 300, deleting: 4000 };
const EVERY_SIZE = 4321;

function readLimits(account?: TestAccount): Promise<Response> {
	const headers = account ? { cookie: account.cookie } : undefined;
	return send('GET', '/api/storage-limits', undefined, headers);
}

async function expectStorage(account: TestAccount, usedBytes: number) {
	const response = await readLimits(account);
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({
		storage: { usedBytes, warningBytes: WARNING_BYTES, limitBytes: LIMIT_BYTES }
	});
}

describe('GET /api/storage-limits', () => {
	it('counts the backup reserve while no file is stored', async () => {
		await expectStorage(await createAccount('dosen.satu', 'lecturer'), BACKUP_BYTES);
	});

	it('counts the files of every state, whoever uploaded them', async () => {
		const lecturer = await createAccount('dosen.satu', 'lecturer');
		const student = await createAccount('mahasiswa.satu', 'student');
		for (const [state, size] of Object.entries(SIZES_BY_STATE)) {
			const uploader = state === 'stored' ? student : lecturer;
			await createFileRow(uploader, { state, size_bytes: size });
		}

		await expectStorage(lecturer, BACKUP_BYTES + EVERY_SIZE);
	});

	it.each([
		['a student', 'student', 403, 'forbidden'],
		['a visitor', null, 401, 'unauthenticated']
	] as const)('refuses %s', async (_who, role, status, code) => {
		const account = role ? await createAccount('mahasiswa.satu', role) : undefined;

		const response = await readLimits(account);

		expect(response.status).toBe(status);
		expect(await response.json()).toMatchObject({ error: { code, status } });
	});
});
