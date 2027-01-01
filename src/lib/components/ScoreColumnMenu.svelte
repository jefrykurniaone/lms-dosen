<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import AssessmentDeleteDialog from '#lib/components/AssessmentDeleteDialog.svelte';
	import PublicationDialog from '#lib/components/PublicationDialog.svelte';
	import ZeroFillDialog from '#lib/components/ZeroFillDialog.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { ScoreControls } from '#lib/scoring/score-queue.ts';
	import {
		emptyCountOf,
		type AssessmentColumn,
		type ScoreSheet
	} from '#lib/scoring/score-sheet.ts';

	type Props = { sheet: ScoreSheet; assessment: AssessmentColumn; controls: ScoreControls };
	type Action = 'publication' | 'zero-fill' | 'delete';

	let { sheet, assessment, controls }: Readonly<Props> = $props();

	const id = $props.id();
	const triggerId = `${id}-trigger`;
	const hintId = `${id}-delete-hint`;

	let isLeavingMenu = false;
	let opening = $state.raw<{ action: Action; assessment: AssessmentColumn } | null>(null);

	const isPublished = $derived(assessment.publishedAt !== null);
	const status = $derived(isPublished ? m.assessments_published() : m.assessments_draft());
	const emptyCount = $derived(emptyCountOf(sheet, assessment.id));

	function edit() {
		isLeavingMenu = true;
		controls.edit(assessment, triggerId);
	}

	function open(action: Action) {
		isLeavingMenu = true;
		opening = { action, assessment };
	}

	function keepFocus(event: Event) {
		if (isLeavingMenu) event.preventDefault();
		isLeavingMenu = false;
	}
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger id={triggerId}>
		{#snippet child({ props })}
			<Button
				{...props}
				variant="ghost"
				size="xs"
				aria-label={m.scores_menu_label({ name: assessment.name, status })}
			>
				<span
					aria-hidden="true"
					class={[
						'size-2 rounded-full border border-current',
						isPublished && 'bg-current text-brand'
					]}
				></span>
				{status}
				<ChevronDownIcon aria-hidden="true" />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content class="w-auto max-w-72 min-w-56" align="end" onCloseAutoFocus={keepFocus}>
		<p class="px-2 py-1.5 text-sm text-muted-foreground">
			{m.scores_not_scored({ count: emptyCount })}
		</p>
		<DropdownMenu.Item onSelect={edit}>{m.assessments_edit_title()}</DropdownMenu.Item>
		{#if emptyCount > 0}
			<DropdownMenu.Item onSelect={() => open('zero-fill')}>
				{m.assessments_zero_fill()}
			</DropdownMenu.Item>
		{/if}
		<DropdownMenu.Item
			aria-describedby={isPublished ? hintId : undefined}
			onSelect={() => open('publication')}
		>
			{isPublished ? m.assessments_withdraw() : m.assessments_publish()}
		</DropdownMenu.Item>
		{#if isPublished}
			<p id={hintId} class="px-2 py-1.5 text-sm text-muted-foreground">
				{m.assessments_delete_published_hint()}
			</p>
		{:else}
			<DropdownMenu.Item variant="destructive" onSelect={() => open('delete')}>
				{m.assessments_delete()}
			</DropdownMenu.Item>
		{/if}
	</DropdownMenu.Content>
</DropdownMenu.Root>

{#key opening}
	{#if opening?.action === 'publication'}
		<PublicationDialog {sheet} assessment={opening.assessment} {controls} returnId={triggerId} />
	{:else if opening?.action === 'zero-fill'}
		<ZeroFillDialog {sheet} assessment={opening.assessment} {controls} returnId={triggerId} />
	{:else if opening}
		<AssessmentDeleteDialog
			{sheet}
			assessment={opening.assessment}
			{controls}
			returnId={triggerId}
		/>
	{/if}
{/key}
