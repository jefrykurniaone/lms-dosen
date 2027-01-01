<script lang="ts">
	import { tick } from 'svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { readParallelSheets } from '#lib/scoring/parallel-sheets.ts';
	import {
		hasImpact,
		impactOf,
		shouldCount,
		type ImpactConfirmation,
		type SectionImpact
	} from '#lib/scoring/scheme-impact.ts';

	const id = $props.id();

	let isOpen = $state(false);
	let isAdding = $state(false);
	let isCounting = $state(false);
	let impacts = $state.raw<SectionImpact[] | null>(null);
	let returnTarget: HTMLElement | null = null;
	let recount: () => Promise<SectionImpact[] | null>;
	let settle: (shouldSave: boolean) => void;
	let shouldSave = false;
	let closings = 0;

	export const confirm: ImpactConfirmation['confirm'] = async (view, change, returnTo) => {
		const { scheme, parallelSections } = view;
		returnTarget = returnTo;
		if (!scheme || !change || !shouldCount(scheme, change)) return true;
		recount = async () => {
			try {
				return impactOf(await readParallelSheets(parallelSections), scheme, change);
			} catch {
				return null;
			}
		};
		const found = await recount();
		if (found && !hasImpact(found)) return true;
		impacts = found;
		isAdding = change.kind === 'add';
		shouldSave = false;
		isOpen = true;
		return new Promise((resolve) => (settle = resolve));
	};

	async function retry() {
		if (isCounting) return;
		isCounting = true;
		const asked = closings;
		const found = await recount();
		isCounting = false;
		if (asked !== closings) return;
		if (found && !hasImpact(found)) return close(true);
		impacts = found;
		await tick();
		if (found) document.getElementById(`${id}-cancel`)?.focus();
	}

	function close(isConfirmed: boolean) {
		closings += 1;
		shouldSave = isConfirmed;
		isOpen = false;
	}

	function changeOpen(shouldOpen: boolean) {
		if (!shouldOpen) close(false);
	}

	function answer(event: Event) {
		event.preventDefault();
		returnTarget?.focus();
		settle(shouldSave);
	}
</script>

{#snippet counts(impact: SectionImpact)}
	{#if isAdding}
		<p>{m.grading_impact_incomplete({ count: impact.changedScores })}</p>
	{:else}
		<p>{m.grading_impact_scores({ count: impact.changedScores })}</p>
		<p>{m.grading_impact_letters({ count: impact.changedLetters })}</p>
	{/if}
	{#if impact.affectedStudents > 0}
		<p>{m.grading_impact_visible({ count: impact.visibleStudents })}</p>
	{/if}
{/snippet}

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Content interactOutsideBehavior="ignore" onCloseAutoFocus={answer}>
		<Dialog.Title class="pr-8 text-lg leading-snug">{m.grading_impact_title()}</Dialog.Title>
		<Dialog.Description class="wrap-anywhere">
			{#if !impacts}
				{m.grading_impact_failed()}
			{:else if isAdding}
				{m.grading_impact_add_description()}
			{:else}
				{m.grading_impact_description()}
			{/if}
		</Dialog.Description>
		{#if impacts}
			<ul class="flex flex-col gap-4">
				{#each impacts as impact (impact.section.id)}
					<li class="wrap-anywhere">
						<h3 class="font-semibold">
							{m.grading_impact_section({ name: impact.section.name })}
						</h3>
						{@render counts(impact)}
					</li>
				{/each}
			</ul>
		{/if}
		<p role="status" class="text-muted-foreground empty:hidden">
			{isCounting ? m.grading_impact_counting() : ''}
		</p>
		<div class="flex flex-wrap justify-end gap-2">
			<Button id="{id}-cancel" variant="outline" onclick={() => close(false)}>
				{m.action_cancel()}
			</Button>
			{#if !impacts}
				<Button variant="outline" aria-disabled={isCounting} onclick={retry}>
					{m.action_retry()}
				</Button>
			{/if}
			<Button onclick={() => close(true)}>
				{impacts ? m.action_save() : m.grading_impact_save_anyway()}
			</Button>
		</div>
	</Dialog.Content>
</Dialog.Root>
