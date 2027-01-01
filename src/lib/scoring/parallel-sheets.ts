import { apiRequest } from '#lib/api-client.ts';
import { sheetOf, type ScoreSheet } from '#lib/scoring/score-sheet.ts';
import type { ParallelSection } from '#lib/server/grading-schemes.ts';
import type { SectionScores } from '#lib/server/section-scores.ts';

export type ParallelSheet = { section: ParallelSection; sheet: ScoreSheet };

async function readSheet(section: ParallelSection): Promise<ParallelSheet[]> {
	const answer = await apiRequest<SectionScores>(`/api/sections/${section.id}/scores`);
	const sheet = sheetOf(answer);
	return sheet ? [{ section, sheet }] : [];
}

export async function readParallelSheets(
	sections: readonly ParallelSection[]
): Promise<ParallelSheet[]> {
	return (await Promise.all(sections.map(readSheet))).flat();
}
