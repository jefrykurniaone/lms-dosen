<script lang="ts">
	import { MediaQuery } from 'svelte/reactivity';
	import RubricGrade from '#lib/components/RubricGrade.svelte';
	import ScoreHistory from '#lib/components/ScoreHistory.svelte';
	import ScoreOrigin from '#lib/components/ScoreOrigin.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Sheet from '#lib/components/ui/sheet/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import {
		shownCellOf,
		shownScoreOf,
		type QueuedScores,
		type ScoreControls
	} from '#lib/scoring/score-queue.ts';
	import {
		cellOf,
		columnsOf,
		summaryOf,
		type AssessmentColumn,
		type CellPosition,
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
	const narrow = new MediaQuery('width < 64rem');
	let moveTo: CellPosition | null = null;

	let isShown = $derived(isOpen && narrow.current);

	const summary = $derived(summaryOf(sheet, student.id));
	const assessment = $derived(columnsOf(sheet).find((column) => column.id === assessmentId));
	const groupCells = $derived(columnsOf(sheet).flatMap(groupCellsOf));

	function groupCellsOf({ id: columnId, name }: AssessmentColumn) {
		const position = { assessmentId: columnId, studentId: student.id };
		const { group } = cellOf(sheet, position);
		if (!group) return [];
		const target = { kind: 'group' as const, assessmentId: columnId, groupId: group.id };
		const { value: groupValue } = shownScoreOf(sheet, queued, target);
		const cell = shownCellOf(sheet, queued, position);
		return [{ name, position, group, groupValue, cell }];
	}

	function numberText(value: number | null): string {
		return value === null ? '–' : formatHundredths(value, getLocale());
	}

	function valueOf(column: AssessmentColumn): number | null {
		if (draft) return 'value' in draft ? draft.value : null;
		return shownCellOf(sheet, queued, { assessmentId: column.id, studentId: student.id }).value;
	}

	function distinguish(position: CellPosition) {
		if (!controls.queue.distinguish(position)) return;
		if (!isShown) {
			void controls.focusCell(position);
			return;
		}
		moveTo = position;
		isShown = false;
	}

	function switchOverride(position: CellPosition, isOverride: boolean) {
		if (isOverride) controls.queue.restore(position);
		else distinguish(position);
	}

	function leaveSheet(event: Event) {
		event.preventDefault();
		controls.closeDetail();
		if (moveTo) void controls.focusCell(moveTo);
		moveTo = null;
	}
</script>

{#snippet headline()}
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
{/snippet}

{#snippet componentScores()}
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
{/snippet}

{#snippet groupAction({ name, position, groupValue, cell, group }: (typeof groupCells)[number])}
	{const isBlocked = $derived(!cell.isOverride && cell.value === null)}
	{const hintId = $derived(`${id}-hint-${position.assessmentId}`)}
	{#if cell.isOverride}
		<p id={hintId} class="text-muted-foreground">
			{m.scores_group_restore_effect({
				value: groupValue === null ? m.scores_empty_value() : numberText(groupValue)
			})}
		</p>
	{:else if isBlocked}
		<p id={hintId} class="text-muted-foreground">
			{m.scores_group_unscored({ group: group.name })}
		</p>
	{/if}
	<Button
		variant="outline"
		size="sm"
		class="mt-1 h-auto min-h-8 whitespace-normal aria-disabled:opacity-50"
		aria-label={cell.isOverride
			? m.scores_group_restore_item({ assessment: name })
			: m.scores_group_distinguish_item({ assessment: name })}
		aria-describedby={cell.isOverride || isBlocked ? hintId : undefined}
		aria-disabled={isBlocked}
		onclick={() => switchOverride(position, cell.isOverride)}
	>
		{cell.isOverride ? m.scores_group_restore() : m.scores_group_distinguish()}
	</Button>
{/snippet}

{#snippet groupScores()}
	<section class="mt-5 border-t pt-4" aria-labelledby="{id}-groups">
		<h3 id="{id}-groups" class="font-medium">{m.scores_group_heading()}</h3>
		<ul>
			{#each groupCells as item (item.position.assessmentId)}
				<li class="mt-3">
					<p class="wrap-anywhere text-muted-foreground">{item.name}</p>
					<p class="font-medium wrap-anywhere tabular-nums">
						{m.scores_group_score({ group: item.group.name, value: numberText(item.groupValue) })}
					</p>
					{#if item.cell.isOverride}
						<p class="tabular-nums">
							{m.scores_group_own({ value: numberText(item.cell.value) })}
						</p>
					{/if}
					{#if item.cell.failure}
						<p class="font-medium text-destructive">{m.scores_not_saved()}</p>
					{/if}
					{#if student.status === 'active'}
						{@render groupAction(item)}
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/snippet}

{#snippet records()}
	{#if groupCells.length > 0}
		{@render groupScores()}
	{/if}
	{#key student.id}
		<ScoreHistory {sheet} sectionId={controls.sectionId} studentId={student.id} />
	{/key}
{/snippet}

<h2 class="text-lg font-semibold wrap-anywhere">{student.name}</h2>
{@render headline()}
{#if narrow.current}
	{@render componentScores()}
{:else}
	<ScoreOrigin {sheet} studentId={student.id} />
{/if}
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
{#if !narrow.current}
	{@render records()}
{/if}

<Sheet.Root bind:open={isShown}>
	<Sheet.Content
		class="gap-0 data-[side=right]:w-11/12"
		showCloseButton={false}
		aria-describedby={undefined}
		onCloseAutoFocus={leaveSheet}
	>
		<div class="p-4">
			<Button variant="outline" onclick={() => (isShown = false)}>
				{m.scores_detail_close()}
			</Button>
			<Sheet.Title class="mt-4 text-lg font-semibold wrap-anywhere">{student.name}</Sheet.Title>
			{@render headline()}
			<ScoreOrigin {sheet} studentId={student.id} />
			{@render records()}
		</div>
	</Sheet.Content>
</Sheet.Root>
