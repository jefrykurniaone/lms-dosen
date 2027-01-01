import { summarize, type ScoreSummary } from '#lib/scoring/final-score.ts';
import { letterOf, type LetterGrade } from '#lib/scoring/grades.ts';
import type { Scheme, SchemeAssessment } from '#lib/server/grading-schemes.ts';
import type {
	ScoredGroup,
	ScoredStudent,
	ScoreMap,
	SectionScores
} from '#lib/server/section-scores.ts';

type GroupsByStudent = ReadonlyMap<string, ReadonlyMap<string, ScoredGroup>>;

export type ScoreSheet = SectionScores & { scheme: Scheme; groupsByStudent: GroupsByStudent };

export type CellPosition = { assessmentId: string; studentId: string };

export type SheetCell = {
	own: number | null;
	group: { id: string; name: string; value: number | null } | null;
	effective: number | null;
	isOverride: boolean;
};

export type AssessmentColumn = SchemeAssessment & { componentId: string };

export type GradingRules = {
	components: readonly { weight: number; assessments: readonly { id: string }[] }[];
	letterGrades: readonly LetterGrade[];
};

export type StudentSummary = ScoreSummary & { letterGrade: string | null };

export type GroupTarget = { kind: 'group'; assessmentId: string; groupId: string };

export type StudentTarget = CellPosition & { kind: 'student'; groupId: string | null };

export type ScoreTarget = GroupTarget | StudentTarget;

export type SavedScore = {
	target: ScoreTarget;
	value: number | null;
	effective: number | null;
};

const FULL_WEIGHT = 10_000;

function groupsByStudentOf(groups: readonly ScoredGroup[]): GroupsByStudent {
	const found = new Map<string, Map<string, ScoredGroup>>();
	for (const group of groups) {
		const members = found.get(group.assessmentId) ?? new Map<string, ScoredGroup>();
		for (const studentId of group.studentIds) members.set(studentId, group);
		found.set(group.assessmentId, members);
	}
	return found;
}

function scoreIn(scores: ScoreMap, assessmentId: string, ownerId: string): number | null {
	return scores[assessmentId]?.[ownerId] ?? null;
}

function withScoreIn(
	scores: ScoreMap,
	assessmentId: string,
	ownerId: string,
	value: number | null
): ScoreMap {
	const others = Object.entries(scores[assessmentId] ?? {}).filter(([id]) => id !== ownerId);
	const next = value === null ? others : [...others, [ownerId, value] as const];
	return { ...scores, [assessmentId]: Object.fromEntries(next) };
}

export function sheetOf(answer: SectionScores): ScoreSheet | null {
	const { scheme } = answer;
	return scheme && { ...answer, scheme, groupsByStudent: groupsByStudentOf(answer.groups) };
}

export function columnsOf({ scheme }: ScoreSheet): AssessmentColumn[] {
	return scheme.components.flatMap(({ id, assessments }) =>
		assessments.map((assessment) => ({ ...assessment, componentId: id }))
	);
}

export function cellOf(sheet: ScoreSheet, { assessmentId, studentId }: CellPosition): SheetCell {
	const own = scoreIn(sheet.scores, assessmentId, studentId);
	const joined = sheet.groupsByStudent.get(assessmentId)?.get(studentId);
	if (!joined) return { own, group: null, effective: own, isOverride: false };
	const { id, name } = joined;
	const value = scoreIn(sheet.groupScores, assessmentId, id);
	return { own, group: { id, name, value }, effective: own ?? value, isOverride: own !== null };
}

export function summaryOf(
	sheet: ScoreSheet,
	studentId: string,
	rules: GradingRules = sheet.scheme
): StudentSummary {
	const components = rules.components.map(({ weight, assessments }) => ({
		weight,
		values: assessments.map(({ id }) => cellOf(sheet, { assessmentId: id, studentId }).effective)
	}));
	const summary = summarize(components);
	const { finalScore } = summary;
	const letterGrade = finalScore === null ? null : letterOf(finalScore, rules.letterGrades);
	return { ...summary, letterGrade };
}

export function summariesOf(sheet: ScoreSheet): ReadonlyMap<string, StudentSummary> {
	return new Map(sheet.students.map(({ id }) => [id, summaryOf(sheet, id)]));
}

export function averageOf(values: readonly (number | null)[]): number | null {
	const filled = values.filter((value) => value !== null);
	return summarize([{ weight: FULL_WEIGHT, values: filled }]).finalScore;
}

export function activeStudentsOf({ students }: ScoreSheet): ScoredStudent[] {
	return students.filter(({ status }) => status === 'active');
}

export function classValuesOf(sheet: ScoreSheet, assessmentId: string): (number | null)[] {
	return activeStudentsOf(sheet).map(
		({ id }) => cellOf(sheet, { assessmentId, studentId: id }).effective
	);
}

export function emptyCountOf(sheet: ScoreSheet, assessmentId: string): number {
	return classValuesOf(sheet, assessmentId).filter((value) => value === null).length;
}

function withGroupValue(sheet: ScoreSheet, target: GroupTarget, value: number | null): ScoreSheet {
	const { assessmentId, groupId } = target;
	return {
		...sheet,
		groupScores: withScoreIn(sheet.groupScores, assessmentId, groupId, value)
	};
}

export function withSaved(sheet: ScoreSheet, saved: SavedScore): ScoreSheet {
	const { target, value, effective } = saved;
	if (target.kind === 'group') return withGroupValue(sheet, target, value);
	const { assessmentId, studentId, groupId } = target;
	const scores = withScoreIn(sheet.scores, assessmentId, studentId, value);
	const next = { ...sheet, scores };
	if (value !== null || groupId === null) return next;
	return withGroupValue(next, { kind: 'group', assessmentId, groupId }, effective);
}

export function namesOf(
	sheet: ScoreSheet,
	target: ScoreTarget
): { owner: string; assessment: string } | null {
	const owner =
		target.kind === 'group'
			? sheet.groups.find(({ id }) => id === target.groupId)
			: sheet.students.find(({ id }) => id === target.studentId);
	const assessment = columnsOf(sheet).find(({ id }) => id === target.assessmentId);
	return owner && assessment ? { owner: owner.name, assessment: assessment.name } : null;
}
