export type ComponentValues = { weight: number; values: readonly (number | null)[] };

export type ScoreSummary = {
	componentScores: (number | null)[];
	finalScore: number | null;
	collected: { points: number; weight: number };
};

type Fraction = { numerator: bigint; denominator: bigint };
type CompleteComponent = { weight: number; mean: Fraction };

const FULL_WEIGHT = 10_000n;
const ZERO: Fraction = { numerator: 0n, denominator: 1n };

function meanOf(values: readonly (number | null)[]): Fraction | null {
	const scores = values.filter((value) => value !== null);
	if (scores.length === 0 || scores.length < values.length) return null;
	return {
		numerator: scores.reduce((sum, score) => sum + BigInt(score), 0n),
		denominator: BigInt(scores.length)
	};
}

function addWeighted(total: Fraction, { weight, mean }: CompleteComponent): Fraction {
	return {
		numerator:
			total.numerator * mean.denominator + BigInt(weight) * mean.numerator * total.denominator,
		denominator: total.denominator * mean.denominator
	};
}

function roundHalfUp({ numerator, denominator }: Fraction): number {
	return Number((2n * numerator + denominator) / (2n * denominator));
}

function pointsOf(components: readonly CompleteComponent[]): number {
	const { numerator, denominator } = components.reduce(
		(total, component) => addWeighted(total, component),
		ZERO
	);
	return roundHalfUp({ numerator, denominator: denominator * FULL_WEIGHT });
}

export function summarize(components: readonly ComponentValues[]): ScoreSummary {
	const means = components.map(({ values }) => meanOf(values));
	const complete = components.flatMap(({ weight }, index) => {
		const mean = means[index];
		return mean ? [{ weight, mean }] : [];
	});
	const points = pointsOf(complete);
	const isComplete = complete.length > 0 && complete.length === components.length;
	return {
		componentScores: means.map((mean) => mean && roundHalfUp(mean)),
		finalScore: isComplete ? points : null,
		collected: { points, weight: complete.reduce((sum, { weight }) => sum + weight, 0) }
	};
}
