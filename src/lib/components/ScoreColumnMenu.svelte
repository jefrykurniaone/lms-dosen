<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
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

	let { sheet, assessment, controls }: Readonly<Props> = $props();

	const id = $props.id();
	const triggerId = `${id}-trigger`;

	let isEditing = false;

	const status = $derived(
		assessment.publishedAt ? m.assessments_published() : m.assessments_draft()
	);

	function edit() {
		isEditing = true;
		controls.edit(assessment, triggerId);
	}

	function keepFocus(event: Event) {
		if (isEditing) event.preventDefault();
		isEditing = false;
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
						assessment.publishedAt && 'bg-current text-brand'
					]}
				></span>
				{status}
				<ChevronDownIcon aria-hidden="true" />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content class="w-auto min-w-56" align="end" onCloseAutoFocus={keepFocus}>
		<p class="px-2 py-1.5 text-sm text-muted-foreground">
			{m.scores_not_scored({ count: emptyCountOf(sheet, assessment.id) })}
		</p>
		<DropdownMenu.Item onSelect={edit}>{m.assessments_edit_title()}</DropdownMenu.Item>
	</DropdownMenu.Content>
</DropdownMenu.Root>
