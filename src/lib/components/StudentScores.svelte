<script lang="ts">
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { rubricTexts } from '#lib/scoring/rubric-texts.ts';
	import { formatHundredths } from '#lib/scoring/score-text.ts';
	import type { OwnAssessment, OwnComponent, OwnScores } from '#lib/server/own-scores.ts';

	type Answer = { scores: OwnScores | null };

	const COLUMN_COUNT = 3;

	const id = $props.id();
	const session = getSessionState();
	const path = $derived(`/api/sections/${String(page.params.sectionId)}/scores/mine`);

	let answer = $state.raw<Answer | null>(null);
	let hasFailed = $state(false);

	function numberOf(value: number): string {
		return formatHundredths(value, getLocale());
	}

	function assessmentText({ isPublished, value }: OwnAssessment): string {
		if (!isPublished) return m.results_unpublished();
		return value === null ? m.results_unscored() : numberOf(value);
	}

	function componentText({ score, assessments }: OwnComponent): string {
		const [first, ...others] = assessments;
		if (!first) return m.results_unscored();
		if (others.length === 0) return assessmentText(first);
		return score === null ? m.results_incomplete() : numberOf(score);
	}

	async function load(address: string) {
		answer = null;
		hasFailed = false;
		try {
			const latest = await apiRequest<Answer>(address);
			if (address === path) answer = latest;
		} catch (error) {
			if (failureCode(error) === 'unauthenticated') session.user = null;
			if (address === path) hasFailed = true;
		}
	}

	$effect(() => {
		void load(path);
	});
</script>

{#snippet grade({ rubricIndex }: OwnAssessment, indent: string)}
	{const text = $derived(rubricIndex === null ? undefined : rubricTexts(m)[rubricIndex])}
	{#if text}
		<tr>
			<td colspan={COLUMN_COUNT} class={['pr-4 pb-3', indent]}>
				<p class="font-medium">{text.name}</p>
				<p class="text-muted-foreground">{text.criterion}</p>
			</td>
		</tr>
	{/if}
{/snippet}

{#snippet scoreCell(text: string, hasScore: boolean)}
	<td class={['py-2.5 pr-4 text-right tabular-nums', !hasScore && 'text-muted-foreground']}>
		{text}
	</td>
{/snippet}

{#snippet componentRows(component: OwnComponent)}
	{const { name, weight, score, assessments } = $derived(component)}
	<tr class="border-t align-baseline font-medium">
		<th scope="row" class="py-2.5 pr-2 pl-4 text-left font-medium wrap-anywhere">{name}</th>
		<td class="py-2.5 pr-4 text-right tabular-nums">
			{m.results_percent({ value: numberOf(weight) })}
		</td>
		{@render scoreCell(componentText(component), score !== null)}
	</tr>
	{#if assessments.length > 1}
		{#each assessments as assessment (assessment.name)}
			<tr class="border-t align-baseline">
				<th
					scope="row"
					colspan={COLUMN_COUNT - 1}
					class="py-2.5 pr-2 pl-8 text-left font-normal wrap-anywhere"
				>
					{assessment.name}
				</th>
				{@render scoreCell(assessmentText(assessment), assessment.value !== null)}
			</tr>
			{@render grade(assessment, 'pl-8')}
		{/each}
	{:else if assessments[0]}
		{@render grade(assessments[0], 'pl-4')}
	{/if}
{/snippet}

{#snippet total({ finalScore, letterGrade, collected }: OwnScores)}
	<div class="flex max-w-2xl items-start justify-between gap-4 border-t px-4 py-4">
		<div>
			<h3 class="font-semibold">{m.results_final_score()}</h3>
			{#if finalScore === null && collected.weight > 0}
				<p class="text-muted-foreground">
					{m.results_collected({
						points: numberOf(collected.points),
						weight: numberOf(collected.weight)
					})}
				</p>
			{/if}
		</div>
		<div class="min-w-0 text-right">
			<p class="text-xl font-semibold tabular-nums">
				{finalScore === null ? m.results_incomplete() : numberOf(finalScore)}
			</p>
			{#if letterGrade !== null}
				<p class="wrap-anywhere">{m.results_letter_grade({ letter: letterGrade })}</p>
			{/if}
		</div>
	</div>
{/snippet}

<section aria-labelledby={id}>
	<h2 {id} class="px-4 py-3 font-semibold">{m.scores_heading()}</h2>
	{#if answer?.scores}
		<table class="w-full max-w-2xl border-t" aria-labelledby={id}>
			<thead>
				<tr class="text-sm text-muted-foreground">
					<th scope="col" class="py-2 pr-2 pl-4 text-left font-medium">{m.results_component()}</th>
					<th scope="col" class="py-2 pr-4 text-right font-medium">{m.results_weight()}</th>
					<th scope="col" class="py-2 pr-4 text-right font-medium">{m.results_score()}</th>
				</tr>
			</thead>
			<tbody>
				{#each answer.scores.components as component (component.name)}
					{@render componentRows(component)}
				{/each}
			</tbody>
		</table>
		{@render total(answer.scores)}
	{:else if answer}
		<p class="border-t px-4 py-6 text-muted-foreground">{m.results_no_scheme()}</p>
	{:else if hasFailed}
		<div role="alert" class="flex flex-col items-start gap-3 border-t px-4 py-4">
			<p>{m.results_failed()}</p>
			<Button variant="outline" onclick={() => load(path)}>{m.action_retry()}</Button>
		</div>
	{:else}
		<p role="status" class="border-t px-4 py-6 text-muted-foreground">{m.session_loading()}</p>
	{/if}
</section>
