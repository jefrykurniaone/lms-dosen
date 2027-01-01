<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { summarize } from '#lib/scoring/final-score.ts';
	import { cellOf, summaryOf, type ScoreSheet } from '#lib/scoring/score-sheet.ts';
	import { formatHundredths } from '#lib/scoring/score-text.ts';

	type Props = { sheet: ScoreSheet; studentId: string };

	let { sheet, studentId }: Readonly<Props> = $props();

	const id = $props.id();

	const summary = $derived(summaryOf(sheet, studentId));
	const parts = $derived(sheet.scheme.components.map(partOf));

	function partOf(component: ScoreSheet['scheme']['components'][number], index: number) {
		const { weight, assessments } = component;
		const entries = assessments.map(({ id: assessmentId, name }) => ({
			name,
			value: cellOf(sheet, { assessmentId, studentId }).effective
		}));
		const values = entries.map(({ value }) => value);
		return {
			id: component.id,
			name: component.name,
			weight,
			score: summary.componentScores[index] ?? null,
			contribution: summarize([{ weight, values }]).finalScore,
			empty: entries.filter(({ value }) => value === null).map(({ name }) => name)
		};
	}

	function numberText(value: number): string {
		return formatHundredths(value, getLocale());
	}
</script>

<section class="mt-5" aria-labelledby="{id}-heading">
	<h3 id="{id}-heading" class="font-medium">{m.scores_origin_heading()}</h3>
	<ul class="mt-2 flex flex-col gap-2">
		{#each parts as part (part.id)}
			<li>
				<p class="flex justify-between gap-4">
					<span class="min-w-0 wrap-anywhere text-muted-foreground">
						{m.scores_component_heading({ name: part.name, weight: numberText(part.weight) })}
					</span>
					<span class="text-right font-medium tabular-nums">
						{part.score === null ? m.scores_incomplete() : numberText(part.score)}
					</span>
				</p>
				{#if part.contribution !== null}
					<p class="tabular-nums">
						{m.scores_contribution({ points: numberText(part.contribution) })}
					</p>
				{:else if part.empty.length > 0}
					<p class="wrap-anywhere">{m.scores_origin_empty({ names: part.empty.join(', ') })}</p>
				{:else}
					<p>{m.scores_origin_no_assessments()}</p>
				{/if}
			</li>
		{/each}
	</ul>
	<p class="mt-2 text-xs text-muted-foreground">{m.scores_contribution_note()}</p>
</section>
