import type { ParallelSheet } from '#lib/scoring/parallel-sheets.ts';
import type { ValidScheme } from '#lib/scoring/scheme-rules.ts';
import {
	activeStudentsOf,
	summaryOf,
	type GradingRules,
	type ScoreSheet,
	type StudentSummary
} from '#lib/scoring/score-sheet.ts';
import type { ParallelSection, Scheme, SchemeView } from '#lib/server/grading-schemes.ts';

export type SchemeChange =
	| ({ kind: 'scheme' } & Pick<ValidScheme, 'components' | 'letterGrades'>)
	| { kind: 'move'; assessmentId: string; componentId: string }
	| { kind: 'add'; componentId: string };

export type SectionImpact = {
	section: ParallelSection;
	changedScores: number;
	changedLetters: number;
	affectedStudents: number;
	visibleStudents: number;
};

export type ImpactConfirmation = {
	confirm: (
		view: SchemeView,
		change: SchemeChange | null,
		returnTo: HTMLElement | null
	) => Promise<boolean>;
};

type Comparison = { before: StudentSummary; after: StudentSummary };

const ADDED_ASSESSMENT_ID = '';

function componentKeyOf(components: readonly { id: string | null; weight: number }[]): string {
	const keys = components.map(({ id, weight }) => `${id}=${weight}`);
	return JSON.stringify(keys.toSorted((one, other) => one.localeCompare(other)));
}

function lettersOf(letterGrades: GradingRules['letterGrades']): GradingRules['letterGrades'] {
	return letterGrades.map(({ name, minimum }) => ({ name: name.trim(), minimum }));
}

function letterKeyOf(letterGrades: GradingRules['letterGrades']): string {
	return JSON.stringify(lettersOf(letterGrades));
}

function hasAssessment(scheme: Scheme, assessmentId: string, componentId?: string): boolean {
	return scheme.components.some(
		({ id, assessments }) =>
			id === (componentId ?? id) && assessments.some((other) => other.id === assessmentId)
	);
}

export function shouldCount(seen: Scheme, change: SchemeChange): boolean {
	if (change.kind === 'add') return true;
	if (change.kind === 'move') {
		return !hasAssessment(seen, change.assessmentId, change.componentId);
	}
	const isReweighted = componentKeyOf(seen.components) !== componentKeyOf(change.components);
	return isReweighted || letterKeyOf(seen.letterGrades) !== letterKeyOf(change.letterGrades);
}

function isRefused(current: Scheme, seen: Scheme, change: SchemeChange): boolean {
	if (change.kind === 'scheme') {
		if (current.revision !== seen.revision) return true;
		const kept = new Set(change.components.map(({ id }) => id));
		return current.components.some(
			({ id, assessments }) => !kept.has(id) && assessments.length > 0
		);
	}
	if (change.kind === 'move' && !hasAssessment(current, change.assessmentId)) return true;
	return !current.components.some(({ id }) => id === change.componentId);
}

function reweighted(
	current: Scheme,
	change: Extract<SchemeChange, { kind: 'scheme' }>
): GradingRules {
	return {
		letterGrades: lettersOf(change.letterGrades),
		components: change.components.map(({ id, weight }) => ({
			weight,
			assessments: current.components.find((other) => other.id === id)?.assessments ?? []
		}))
	};
}

function rulesAfter(current: Scheme, change: SchemeChange): GradingRules {
	if (change.kind === 'scheme') return reweighted(current, change);
	const placed = change.kind === 'move' ? change.assessmentId : ADDED_ASSESSMENT_ID;
	return {
		letterGrades: current.letterGrades,
		components: current.components.map(({ id, weight, assessments }) => {
			const others = assessments.filter((other) => other.id !== placed);
			const isTarget = id === change.componentId;
			return { weight, assessments: isTarget ? [...others, { id: placed }] : others };
		})
	};
}

function isWhollyPublished({ components }: Scheme): boolean {
	return components.every(({ assessments }) =>
		assessments.every(({ publishedAt }) => publishedAt !== null)
	);
}

function hasNewScore({ before, after }: Comparison): boolean {
	return before.finalScore !== after.finalScore;
}

function hasNewLetter({ before, after }: Comparison): boolean {
	return before.letterGrade !== after.letterGrade;
}

function countsOf(sheet: ScoreSheet, rules: GradingRules): Omit<SectionImpact, 'section'> {
	const compared = activeStudentsOf(sheet).map(({ id }) => ({
		before: summaryOf(sheet, id),
		after: summaryOf(sheet, id, rules)
	}));
	const affected = compared.filter((pair) => hasNewScore(pair) || hasNewLetter(pair));
	const seeing = affected.filter(({ before }) => before.finalScore !== null);
	return {
		changedScores: compared.filter(hasNewScore).length,
		changedLetters: compared.filter(hasNewLetter).length,
		affectedStudents: affected.length,
		visibleStudents: isWhollyPublished(sheet.scheme) ? seeing.length : 0
	};
}

export function impactOf(
	sheets: readonly ParallelSheet[],
	seen: Scheme,
	change: SchemeChange
): SectionImpact[] {
	return sheets.map(({ section, sheet }) => {
		const isKept = isRefused(sheet.scheme, seen, change);
		const rules = isKept ? sheet.scheme : rulesAfter(sheet.scheme, change);
		return { section, ...countsOf(sheet, rules) };
	});
}

export function hasImpact(impacts: readonly SectionImpact[]): boolean {
	return impacts.some(({ affectedStudents }) => affectedStudents > 0);
}
