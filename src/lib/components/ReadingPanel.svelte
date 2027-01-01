<script lang="ts">
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { getContext, untrack, type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { resolve } from '$app/paths';
	import PdfFile from '#lib/components/PdfFile.svelte';
	import RubricGrade from '#lib/components/RubricGrade.svelte';
	import ScoreInput from '#lib/components/ScoreInput.svelte';
	import SubmissionItems from '#lib/components/SubmissionItems.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { QueuedScore, ScoreQueue, ShownScore } from '#lib/scoring/score-queue.ts';
	import type { AssessmentColumn } from '#lib/scoring/score-sheet.ts';
	import { formatHundredths, type ParsedHundredths } from '#lib/scoring/score-text.ts';
	import type { StatusRow } from '#lib/server/submission-status.ts';
	import type { SubmissionItem } from '#lib/server/submissions.ts';
	import { itemKeyOf } from '#lib/submission-item-key.ts';
	import { formatWib } from '#lib/wib-time.ts';

	type Props = {
		sectionId: string;
		assignmentId: string;
		row: StatusRow;
		assessment: AssessmentColumn | undefined;
		minimums: readonly number[];
		score: ShownScore | null;
		outcome: QueuedScore | null;
		queue: ScoreQueue;
		inputId: string;
		previous: StatusRow | undefined;
		next: StatusRow | undefined;
		onmove: (row: StatusRow, event: MouseEvent) => void;
		ontype: (draft: ParsedHundredths | null) => void;
	};

	let {
		sectionId,
		assignmentId,
		row,
		assessment,
		minimums,
		score,
		outcome,
		queue,
		inputId,
		previous,
		next,
		onmove,
		ontype
	}: Readonly<Props> = $props();

	const WIDE_SCREEN = 'min-width: 1024px';
	const opened = getContext<{ panel: { label: string; content: Snippet } | null }>(
		'opened-section'
	);
	const wide = new MediaQuery(WIDE_SCREEN);

	let typed = $state.raw<ParsedHundredths | null>(null);
	let chosen = $state.raw<{ ownerId: string; index: number } | null>(null);
	let barHeight = $state(0);

	const isInline = $derived(!wide.current);
	const itemIndex = $derived(chosen?.ownerId === row.owner.id ? chosen.index : 0);
	const item = $derived(row.items[itemIndex]);
	const pdfAddress = $derived(
		item && 'file' in item
			? resolve('/api/sections/[sectionId]/files/[fileId]', { sectionId, fileId: item.file.id })
			: ''
	);
	const heading = $derived(isInline ? 'h3' : 'h2');
	const graded = $derived(typed && 'value' in typed ? typed.value : (score?.value ?? null));
	const ownerLine = $derived.by(() => {
		if (row.owner.kind === 'student') return row.owner.studentNumber;
		const names = row.owner.members.map(({ name }) => name).join(', ');
		return names ? m.submissions_row_members({ names }) : m.submissions_row_no_members();
	});
	const announcement = $derived.by(() => {
		if (score?.isSaving) return m.scores_saving();
		if (!assessment || !outcome) return '';
		const names = { owner: row.owner.name, assessment: assessment.name };
		if (outcome.failure) return m.scores_failed_one(names);
		if (outcome.value === null) return m.scores_cleared(names);
		return m.scores_saved({ ...names, value: formatHundredths(outcome.value, getLocale()) });
	});

	function type(draft: ParsedHundredths | null) {
		typed = draft;
		ontype(draft);
	}

	let wasInline = !wide.current;
	$effect.pre(() => {
		if (isInline === wasInline) return;
		wasInline = isInline;
		const focused = document.activeElement;
		if (focused instanceof HTMLInputElement) untrack(() => focused.blur());
	});

	$effect(() => {
		if (isInline) return;
		opened.panel = { label: m.reading_panel_label(), content: side };
		return () => {
			if (opened.panel?.content === side) opened.panel = null;
		};
	});
</script>

{#snippet identity()}
	<svelte:element this={heading} class="text-lg font-semibold wrap-anywhere">
		{row.owner.name}
	</svelte:element>
{/snippet}

{#snippet facts()}
	<div class="flex flex-col gap-1">
		<p class="wrap-anywhere text-muted-foreground tabular-nums">{ownerLine}</p>
		{#if row.submittedAt}
			<p>
				<time datetime={row.submittedAt}>
					{m.submissions_time({ moment: formatWib(new Date(row.submittedAt), getLocale()) })}
				</time>
			</p>
		{:else}
			<p class="font-medium">{m.submissions_row_missing()}</p>
		{/if}
		{#if row.status === 'late'}
			<p class="font-medium text-destructive">{m.submissions_late()}</p>
		{/if}
		{#if row.isChangedAfterGrading}
			<p class="font-medium text-destructive">{m.submissions_row_changed_after_grading()}</p>
		{/if}
	</div>
{/snippet}

{#snippet field()}
	{#if assessment && score}
		<div class="flex flex-col items-start gap-1">
			<label for={inputId} class="font-medium wrap-anywhere">
				{m.reading_score({ assessment: assessment.name })}
			</label>
			{#key row.owner.id}
				<ScoreInput
					id={inputId}
					label={m.reading_score_label({ assessment: assessment.name, name: row.owner.name })}
					value={score.value}
					failure={score.failure}
					shouldSaveUnchanged
					onsave={(value: number | null) => queue.save(score.target, value)}
					onretry={() => queue.retry(score.target)}
					onrevert={() => queue.discard(score.target)}
					ontype={type}
				/>
			{/key}
		</div>
	{:else}
		<div class="flex flex-col items-start gap-1">
			<p>{m.reading_not_linked()}</p>
			<Button
				variant="link"
				class="px-0"
				href={resolve('/sections/[sectionId]/assignments/[assignmentId]', {
					sectionId,
					assignmentId
				})}
			>
				{m.reading_open_assignment()}
			</Button>
		</div>
	{/if}
{/snippet}

{#snippet grade()}
	<p role="status" class="text-xs text-muted-foreground empty:sr-only">{announcement}</p>
	{#if assessment?.hasRubric}
		<div><RubricGrade value={graded} {minimums} /></div>
	{/if}
{/snippet}

{#snippet step(target: StatusRow | undefined, label: string, isForward: boolean)}
	<Button
		variant="outline"
		size={isInline ? 'sm' : 'default'}
		aria-disabled={!target}
		class="aria-disabled:opacity-50"
		onclick={(event: MouseEvent) => target && onmove(target, event)}
	>
		{#if !isForward}<ChevronLeftIcon aria-hidden="true" />{/if}
		{label}
		{#if isForward}<ChevronRightIcon aria-hidden="true" />{/if}
	</Button>
{/snippet}

{#snippet steps()}
	<div class="flex flex-wrap gap-2">
		{@render step(previous, m.reading_previous(), false)}
		{@render step(next, m.reading_next(), true)}
	</div>
{/snippet}

{#snippet side()}
	<div class="sticky top-5 flex flex-col gap-4">
		{@render identity()}
		{@render facts()}
		{@render field()}
		{@render grade()}
		{@render steps()}
	</div>
{/snippet}

{#snippet document_(part: SubmissionItem)}
	{#if 'file' in part && part.file.format === 'pdf'}
		{#key part.file.id}
			<PdfFile
				address={pdfAddress}
				toolbarTop={isInline ? barHeight : 0}
				heading={part.file.name}
			/>
		{/key}
	{:else}
		<div class="flex flex-col gap-2 px-4 py-3">
			{#if 'file' in part}<p>{m.reading_download_hint()}</p>{/if}
			<SubmissionItems {sectionId} items={[part]} />
		</div>
	{/if}
{/snippet}

{#snippet parts()}
	<div role="group" aria-label={m.reading_items_label()} class="flex flex-wrap gap-2 px-4 py-2">
		{#each row.items as part, index (itemKeyOf(row.items, part, index))}
			<Button
				variant={index === itemIndex ? 'default' : 'outline'}
				aria-pressed={index === itemIndex}
				class="h-auto min-h-9 max-w-full wrap-anywhere whitespace-normal"
				onclick={() => (chosen = { ownerId: row.owner.id, index })}
			>
				{'file' in part ? part.file.name : part.url}
			</Button>
		{/each}
	</div>
{/snippet}

<div
	class="flex min-w-0 flex-col **:scroll-mt-[calc(var(--reading-bar)+4rem)]"
	style:--reading-bar="{isInline ? barHeight : 0}px"
>
	{#if isInline}
		<div
			class="sticky top-0 z-20 flex flex-col gap-2 border-y bg-card px-4 py-2"
			bind:offsetHeight={barHeight}
		>
			{@render identity()}
			<div class="flex flex-wrap items-end justify-between gap-2">
				{@render field()}
				{@render steps()}
			</div>
		</div>
		<div class="flex flex-col gap-2 px-4 py-3 text-sm">
			{@render facts()}
			{@render grade()}
		</div>
	{/if}
	{#if row.items.length > 1}{@render parts()}{/if}
	{#if item}
		{@render document_(item)}
	{:else}
		<p class="px-4 py-6 text-muted-foreground">{m.reading_nothing()}</p>
	{/if}
</div>
