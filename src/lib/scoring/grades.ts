export type LetterGrade = { name: string; minimum: number };

export function rubricIndexOf(value: number, minimums: readonly number[]): number {
	return minimums.findLastIndex((minimum) => value >= minimum);
}

export function letterOf(finalScore: number, letterGrades: readonly LetterGrade[]): string {
	const grade = letterGrades.find(({ minimum }) => finalScore >= minimum);
	if (!grade) throw new Error(`No letter grade covers the final score ${finalScore}`);
	return grade.name;
}
