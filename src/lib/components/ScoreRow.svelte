<script lang="ts">
	import RubricGrade from '#lib/components/RubricGrade.svelte';
	import ScoreInput from '#lib/components/ScoreInput.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { shownCellOf, type QueuedScores, type ScoreControls } from '#lib/scoring/score-queue.ts';
	import type { AssessmentColumn, ScoreSheet, StudentSummary } from '#lib/scoring/score-sheet.ts';
	import { formatHundredths, type ParsedHundredths } from '#lib/scoring/score-text.ts';
	import type { ScoredStudent } from '#lib/server/section-scores.ts';

	type Props = {
		sheet: ScoreSheet;
		queued: QueuedScores;
		student: ScoredStudent;
		columns: AssessmentColumn[];
		componentIndex?: number;
		summary?: StudentSummary;
		controls: ScoreControls;
	};

	let {
		sheet,
		queued,
		student,
		columns,
		componentIndex = -1,
		summary,
		controls
	}: Readonly<Props> = $props();

	const id = $props.id();
	const detailId = `${id}-detail`;
	const CELL = 'border-b px-3 py-1.5 align-top';
	const RESULT = `${CELL} text-right leading-8 tabular-nums`;

	let typed = $state.raw<{ assessmentId: string; value: number | null } | null>(null);

	const isActive = $derived(student.status === 'active');
	const componentScore = $derived(summary?.componentScores[componentIndex] ?? null);

	function numberText(value: number | null): string {
		return value === null ? '–' : formatHundredths(value, getLocale());
	}

	function type(assessmentId: string, draft: ParsedHundredths | null) {
		typed = draft && 'value' in draft ? { assessmentId, value: draft.value } : null;
		controls.type({ assessmentId, studentId: student.id }, draft);
	}
</script>

{#snippet identity()}
	<div class={['flex items-start gap-x-2 gap-y-1', !summary && 'flex-col']}>
		<div class="min-w-0 flex-1 wrap-anywhere">
			<span class="font-medium">{student.name}</span>
			<span class="block font-normal text-muted-foreground tabular-nums">
				{student.studentNumber}
			</span>
			{#if !isActive}
				<span class="block font-medium text-destructive">{m.scores_removed()}</span>
			{/if}
		</div>
		<Button
			id={detailId}
			variant="outline"
			size="xs"
			class="mt-1 lg:hidden"
			aria-label={m.scores_detail_open_item({ name: student.name })}
			onclick={() => controls.openDetail(student.id, detailId)}
		>
			{m.scores_detail_open()}
		</Button>
	</div>
{/snippet}

{#snippet field(column: AssessmentColumn)}
	{const position = $derived({ assessmentId: column.id, studentId: student.id })}
	{const cell = $derived(shownCellOf(sheet, queued, position))}
	<div class={['flex', summary ? 'items-start justify-end gap-2' : 'flex-col items-end']}>
		{#if isActive}
			<ScoreInput
				id={controls.inputId(position)}
				label={m.scores_cell_label({ assessment: column.name, name: student.name })}
				value={cell.value}
				failure={cell.failure}
				note={cell.isOverride ? m.scores_override() : ''}
				onsave={(value: number | null) => controls.queue.save(cell.target, value)}
				onretry={() => controls.queue.retry(cell.target)}
				onrevert={() => controls.queue.discard(cell.target)}
				onmove={(step: 1 | -1) => controls.move(position, step)}
				ontype={(draft: ParsedHundredths | null) => type(column.id, draft)}
				onfocus={() => controls.activate(position)}
			/>
		{:else}
			<span class="w-20 px-2 text-right leading-8 tabular-nums">{numberText(cell.value)}</span>
		{/if}
		{#if column.hasRubric}
			<span
				class={['text-xs text-muted-foreground', summary ? 'w-20 text-left leading-8' : 'mt-1']}
			>
				<RubricGrade
					isNameOnly
					value={typed?.assessmentId === column.id ? typed.value : cell.value}
					minimums={sheet.scheme.rubricMinimums}
				/>
			</span>
		{/if}
	</div>
{/snippet}

{#if summary}
	<tr class="group/row focus-within:bg-accent">
		<th
			scope="row"
			class="sticky left-0 z-10 w-60 min-w-60 border-b bg-card py-1.5 pr-3 pl-4 text-left align-top group-focus-within/row:bg-accent"
		>
			{@render identity()}
		</th>
		{#each columns as column (column.id)}
			<td class={CELL}>{@render field(column)}</td>
		{/each}
		{#if componentIndex >= 0}
			<td class={RESULT}>{numberText(componentScore)}</td>
		{/if}
		{#if summary.finalScore === null}
			<td colspan="2" class={[CELL, 'leading-8 text-muted-foreground']}>
				{m.scores_incomplete()}
			</td>
		{:else}
			<td class={[RESULT, 'font-semibold']}>{numberText(summary.finalScore)}</td>
			<td class={[CELL, 'leading-8 font-semibold']}>{summary.letterGrade}</td>
		{/if}
	</tr>
{:else}
	<li class="flex items-start gap-3 border-b px-4 py-2 focus-within:bg-accent">
		<div class="min-w-0 flex-1">{@render identity()}</div>
		{#each columns as column (column.id)}
			{@render field(column)}
		{/each}
	</li>
{/if}
