<script lang="ts">
	import { tick } from 'svelte';
	import RubricGrade from '#lib/components/RubricGrade.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { shownCellOf, type QueuedScores, type ScoreControls } from '#lib/scoring/score-queue.ts';
	import {
		columnsOf,
		summaryOf,
		type AssessmentColumn,
		type ScoreSheet
	} from '#lib/scoring/score-sheet.ts';
	import { formatHundredths, type ParsedHundredths } from '#lib/scoring/score-text.ts';
	import type { ScoredStudent } from '#lib/server/section-scores.ts';

	type Props = {
		sheet: ScoreSheet;
		queued: QueuedScores;
		student: ScoredStudent;
		assessmentId: string | null;
		draft: ParsedHundredths | null;
		isOpen: boolean;
		controls: ScoreControls;
	};

	let { sheet, queued, student, assessmentId, draft, isOpen, controls }: Readonly<Props> = $props();

	const id = $props.id();

	const summary = $derived(summaryOf(sheet, student.id));
	const assessment = $derived(columnsOf(sheet).find((column) => column.id === assessmentId));

	function numberText(value: number | null): string {
		return value === null ? '–' : formatHundredths(value, getLocale());
	}

	function valueOf(column: AssessmentColumn): number | null {
		if (draft) return 'value' in draft ? draft.value : null;
		return shownCellOf(sheet, queued, { assessmentId: column.id, studentId: student.id }).value;
	}

	async function focusHeading() {
		await tick();
		document.getElementById(`${id}-name`)?.focus();
	}

	$effect(() => {
		if (isOpen) void focusHeading();
	});
</script>

<h2 id="{id}-name" tabindex="-1" class="rounded-sm text-lg font-semibold wrap-anywhere">
	{student.name}
</h2>
<p class="text-muted-foreground tabular-nums">{student.studentNumber}</p>
{#if student.status === 'removed'}
	<p class="font-medium text-destructive">{m.scores_removed()}</p>
{/if}
{#if summary.finalScore === null}
	<p class="mt-4 text-lg font-semibold">{m.scores_incomplete()}</p>
	<p class="text-muted-foreground">{m.scores_final_score()}</p>
{:else}
	<p class="mt-4 text-4xl font-semibold tabular-nums">{numberText(summary.finalScore)}</p>
	<p class="text-muted-foreground">
		{m.scores_final_with_letter({ letter: summary.letterGrade ?? '' })}
	</p>
{/if}
<h3 class="mt-5 font-medium">{m.scores_components_heading()}</h3>
<dl class="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2">
	{#each sheet.scheme.components as component, index (component.id)}
		<dt class="wrap-anywhere text-muted-foreground">
			{m.scores_component_heading({
				name: component.name,
				weight: formatHundredths(component.weight, getLocale())
			})}
		</dt>
		<dd class="text-right font-medium tabular-nums">
			{#if summary.componentScores[index] == null}
				{m.scores_incomplete()}
			{:else}
				{numberText(summary.componentScores[index])}
			{/if}
		</dd>
	{/each}
</dl>
{#if assessment}
	{const value = $derived(valueOf(assessment))}
	<div class="mt-5 border-t pt-4">
		<h3 class="wrap-anywhere text-muted-foreground">{assessment.name}</h3>
		<p class="text-lg font-semibold tabular-nums">{numberText(value)}</p>
		{#if assessment.hasRubric}
			<RubricGrade {value} minimums={sheet.scheme.rubricMinimums} />
		{/if}
	</div>
{/if}
{#if isOpen}
	<Button variant="outline" class="mt-5 lg:hidden" onclick={controls.closeDetail}>
		{m.scores_detail_close()}
	</Button>
{/if}
