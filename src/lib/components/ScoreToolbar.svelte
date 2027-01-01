<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Checkbox } from '#lib/components/ui/checkbox/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import * as Tabs from '#lib/components/ui/tabs/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { QueuedScore, QueuedScores, ScoreControls } from '#lib/scoring/score-queue.ts';
	import { namesOf, type ScoreSheet } from '#lib/scoring/score-sheet.ts';
	import { formatHundredths } from '#lib/scoring/score-text.ts';
	import { getLocale } from '#lib/paraglide/runtime.js';

	type Props = {
		sheet: ScoreSheet;
		queued: QueuedScores;
		controls: ScoreControls;
		outcome: QueuedScore | null;
		allTab: string | null;
		search: string;
		shouldShowRemoved: boolean;
		shownCount: number;
		totalCount: number;
	};

	let {
		sheet,
		queued,
		controls,
		outcome,
		allTab,
		search = $bindable(),
		shouldShowRemoved = $bindable(),
		shownCount,
		totalCount
	}: Props = $props();

	const id = $props.id();
	const FAILURES: Record<string, () => string> = {
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		unauthenticated: () => m.failure_session_ended()
	};

	let isReloading = $state(false);
	let hasReloaded = $state(false);
	let outcomeBefore = $state.raw<QueuedScore | null>(null);

	const hasRemoved = $derived(sheet.students.some(({ status }) => status === 'removed'));
	const failures = $derived([...queued.values()].flatMap(({ failure }) => failure ?? []));
	const isSaving = $derived(failures.length < queued.size);
	const reason = $derived((FAILURES[failures.at(-1) ?? ''] ?? m.failure_unexpected)());

	const reloadText = $derived(hasReloaded ? m.scores_reloaded() : '');
	const announcement = $derived(
		outcome && outcome !== outcomeBefore ? textOf(outcome) : reloadText
	);

	function textOf({ target, value, failure }: QueuedScore): string {
		const names = namesOf(sheet, target);
		if (!names) return '';
		if (failure) return m.scores_failed_one(names);
		if (value === null) return m.scores_cleared(names);
		return m.scores_saved({ ...names, value: formatHundredths(value, getLocale()) });
	}

	async function reload() {
		if (isReloading) return;
		isReloading = true;
		hasReloaded = false;
		outcomeBefore = outcome;
		if (await controls.reload()) {
			hasReloaded = true;
			outcomeBefore = outcome;
		}
		isReloading = false;
	}
</script>

<div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-2">
	{#if allTab}
		<Tabs.List aria-label={m.scores_tabs_label()} class="h-auto! flex-wrap justify-start">
			<Tabs.Trigger value={allTab} class="flex-none">{m.scores_all_components()}</Tabs.Trigger>
			{#each sheet.scheme.components as component (component.id)}
				<Tabs.Trigger
					value={component.id}
					class="max-w-full flex-none wrap-anywhere whitespace-normal"
				>
					{component.name}
				</Tabs.Trigger>
			{/each}
		</Tabs.List>
	{/if}
	<div class="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-4 gap-y-2">
		{#if hasRemoved}
			<div class="flex items-center gap-2">
				<Checkbox id="{id}-removed" bind:checked={shouldShowRemoved} />
				<Label for="{id}-removed" class="min-h-6">{m.students_removed_show()}</Label>
			</div>
		{/if}
		<Input
			type="search"
			bind:value={search}
			aria-label={m.scores_search_label()}
			placeholder={m.scores_search_label()}
			autocomplete="off"
			class="max-md:flex-1 max-md:basis-40 md:w-56"
		/>
		<Button
			variant="outline"
			aria-disabled={isReloading}
			class="aria-disabled:opacity-70"
			onclick={reload}
		>
			{m.scores_reload()}
		</Button>
	</div>
</div>
<div class="flex flex-wrap items-center gap-x-4 px-4 pb-2 text-sm text-muted-foreground">
	<p role="status">{m.scores_shown_students({ shown: shownCount, total: totalCount })}</p>
	<p role="status">{announcement}</p>
	{#if isSaving}<p aria-hidden="true">{m.scores_saving()}</p>{/if}
</div>
<div role="alert" class="empty:hidden">
	{#if failures.length > 0}
		<div
			class="mx-4 mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-destructive px-3 py-2"
		>
			<p class="min-w-0 flex-1 basis-60 text-destructive">
				{m.scores_failed_count({ count: failures.length })}
				{reason}
			</p>
			<Button variant="outline" onclick={() => controls.queue.retryAll()}>
				{m.scores_retry_all()}
			</Button>
		</div>
	{/if}
</div>
