<script lang="ts">
	import { untrack } from 'svelte';
	import { apiRequest } from '#lib/api-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { cellOf, columnsOf, type ScoreSheet } from '#lib/scoring/score-sheet.ts';
	import { formatHundredths } from '#lib/scoring/score-text.ts';
	import type { ScoreChangeCause } from '#lib/server/db/grading-schema.ts';
	import type { ScoreChangeView } from '#lib/server/score-changes.ts';
	import { formatWib } from '#lib/wib-time.ts';

	type Props = { sheet: ScoreSheet; sectionId: string; studentId: string };

	let { sheet, sectionId, studentId }: Readonly<Props> = $props();

	const CAUSES: Record<ScoreChangeCause, () => string> = {
		typed: () => m.scores_history_cause_typed(),
		group_score: () => m.scores_history_cause_group_score(),
		override_removed: () => m.scores_history_cause_override_removed(),
		group_changed: () => m.scores_history_cause_group_changed(),
		zero_fill: () => m.scores_history_cause_zero_fill()
	};

	const columns = $derived(columnsOf(sheet));
	const confirmedScores = $derived(
		JSON.stringify(
			columns.map(({ id }) => cellOf(sheet, { assessmentId: id, studentId }).effective)
		)
	);

	let isExpanded = $state(false);
	let changes = $state.raw<ScoreChangeView[] | null>(null);
	let hasFailed = $state(false);
	let toggle = $state<HTMLElement>();
	let loads = 0;

	function nameOf(assessmentId: string): string {
		const column = columns.find(({ id }) => id === assessmentId);
		return column?.name ?? m.scores_unknown_assessment();
	}

	function valueText(value: number | null): string {
		return value === null ? m.scores_empty_value() : formatHundredths(value, getLocale());
	}

	async function load() {
		loads += 1;
		const turn = loads;
		const query = new URLSearchParams({ studentId });
		try {
			const answer = await apiRequest<{ changes: ScoreChangeView[] }>(
				`/api/sections/${sectionId}/score-changes?${query}`
			);
			if (turn !== loads) return;
			changes = answer.changes;
			hasFailed = false;
		} catch {
			if (turn === loads) hasFailed = true;
		}
	}

	function retry() {
		toggle?.focus();
		hasFailed = false;
		void load();
	}

	$effect(() => {
		void confirmedScores;
		if (isExpanded) untrack(() => void load());
	});
</script>

{#snippet entry(change: ScoreChangeView)}
	<p class="font-medium wrap-anywhere">{nameOf(change.assessmentId)}</p>
	<p class="tabular-nums">
		{m.scores_history_values({
			before: valueText(change.oldValue),
			after: valueText(change.newValue)
		})}
	</p>
	<p>{CAUSES[change.cause]()}</p>
	<p class="wrap-anywhere text-muted-foreground">
		{m.scores_history_by({
			moment: formatWib(new Date(change.changedAt), getLocale()),
			name: change.changedBy.name
		})}
	</p>
{/snippet}

<details bind:open={isExpanded} class="mt-5 border-t pt-4">
	<summary bind:this={toggle} class="min-h-6 cursor-pointer rounded-sm font-medium">
		{m.scores_history_heading()}
	</summary>
	{#if hasFailed}
		<div role="alert" class="mt-2 flex flex-col items-start gap-2">
			<p>{m.scores_history_failed()}</p>
			<Button variant="outline" size="sm" onclick={retry}>{m.action_retry()}</Button>
		</div>
	{/if}
	{#if changes === null}
		{#if !hasFailed}
			<p role="status" class="mt-2 text-muted-foreground">{m.session_loading()}</p>
		{/if}
	{:else if changes.length === 0}
		<p class="mt-2 text-muted-foreground">{m.scores_history_none()}</p>
	{:else}
		<ol class="mt-2">
			{#each changes as change, index (changes.length - index)}
				<li class="border-b py-2 last:border-b-0">{@render entry(change)}</li>
			{/each}
		</ol>
	{/if}
</details>
