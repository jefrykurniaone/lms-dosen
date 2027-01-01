import { afterEach, describe, expect, it, vi } from 'vitest';
import { readParallelSheets } from '#lib/scoring/parallel-sheets.ts';
import { emptyCountOf } from '#lib/scoring/score-sheet.ts';
import { apiErrorForStatus } from '#lib/server/api-error.ts';

const SECTIONS = [
	{ id: 'a', name: '1A' },
	{ id: 'b', name: '1B' }
];
const NOT_FOUND = 404;

function answerFor(sectionId: string) {
	return {
		scheme: { revision: 1, components: [], rubricMinimums: [], letterGrades: [] },
		parallelSections: SECTIONS,
		students: [{ id: sectionId, studentNumber: '01', name: 'Ada', status: 'active' }],
		groups: [],
		scores: { uts: sectionId === 'a' ? { a: 7000 } : {} },
		groupScores: {}
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('readParallelSheets', () => {
	it('reads every section once and keeps their order', async () => {
		const paths: string[] = [];
		vi.stubGlobal('fetch', (path: string) => {
			paths.push(path);
			return Promise.resolve(Response.json(answerFor(path.split('/')[3]!)));
		});

		const sheets = await readParallelSheets(SECTIONS);

		expect(paths).toEqual(['/api/sections/a/scores', '/api/sections/b/scores']);
		expect(sheets.map(({ section, sheet }) => [section.name, emptyCountOf(sheet, 'uts')])).toEqual([
			['1A', 0],
			['1B', 1]
		]);
	});

	it('fails as a whole when one section cannot be read', async () => {
		vi.stubGlobal('fetch', (path: string) => {
			if (path.includes('/b/')) {
				const { status, code, message } = apiErrorForStatus(NOT_FOUND);
				const error = { status, code, message, fields: [] };
				return Promise.resolve(Response.json({ error }, { status }));
			}
			return Promise.resolve(Response.json(answerFor('a')));
		});

		await expect(readParallelSheets(SECTIONS)).rejects.toMatchObject({ code: 'not_found' });
	});
});
