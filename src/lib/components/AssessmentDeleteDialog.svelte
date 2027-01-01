<script lang="ts">
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { readParallelSheets } from '#lib/scoring/parallel-sheets.ts';
	import type { ScoreControls } from '#lib/scoring/score-queue.ts';
	import type { AssessmentColumn, ScoreSheet } from '#lib/scoring/score-sheet.ts';

	type Props = {
		sheet: ScoreSheet;
		assessment: AssessmentColumn;
		controls: ScoreControls;
		returnId: string;
	};
	type Row = { id: string; name: string; count: number };

	let { sheet, assessment, controls, returnId }: Readonly<Props> = $props();

	const id = $props.id();
	const CONTENT_ID = 'content';
	const GONE = 'assessment_not_found';
	const FAILURES: Record<string, () => string> = {
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		unauthenticated: () => m.failure_session_ended()
	};

	let isOpen = $state(true);
	let isPending = $state(false);
	let isLeaving = false;
	let rows = $state.raw<Row[] | null>(null);
	let isBlocked = $state(false);
	let isUncounted = $state(false);
	let failure = $state('');

	const total = $derived(rows?.reduce((sum, { count }) => sum + count, 0) ?? null);

	function storedCountOf(other: ScoreSheet): number {
		const own = Object.keys(other.scores[assessment.id] ?? {});
		const ofGroups = Object.keys(other.groupScores[assessment.id] ?? {});
		return own.length + ofGroups.length;
	}

	async function count() {
		rows = null;
		isUncounted = false;
		try {
			await controls.queue.settled();
			const listed = await readParallelSheets(sheet.parallelSections);
			rows = listed.map(({ section, sheet: other }) => ({
				...section,
				count: storedCountOf(other)
			}));
		} catch (error) {
			isUncounted = true;
			failure = (FAILURES[failureCode(error)] ?? m.assessments_count_failed)();
		}
	}

	async function retry() {
		failure = '';
		await count();
	}

	function changeOpen(shouldOpen: boolean) {
		if (!isPending) isOpen = shouldOpen;
	}

	function leave(message: string) {
		isLeaving = true;
		isOpen = false;
		toast.success(message);
	}

	async function block() {
		isBlocked = true;
		await tick();
		document.getElementById(`${id}-cancel`)?.focus();
		await controls.reload();
	}

	async function refuse(error: unknown) {
		const code = failureCode(error);
		if (code === GONE) return leave(m.assessments_gone());
		if (code === 'assessment_published') return block();
		if (code !== 'scores_changed') {
			failure = (FAILURES[code] ?? m.failure_unexpected)();
			return;
		}
		failure = m.assessments_delete_changed();
		await count();
	}

	async function confirm() {
		if (isPending || total === null || isBlocked) return;
		isPending = true;
		failure = '';
		const done = m.assessments_deleted({ name: assessment.name });
		try {
			const path = `/api/sections/${controls.sectionId}/assessments/${assessment.id}`;
			await apiRequest(`${path}?scoreCount=${total}`, { method: 'DELETE' });
			leave(done);
		} catch (error) {
			await refuse(error);
		} finally {
			isPending = false;
		}
	}

	async function restoreFocus(event: Event) {
		event.preventDefault();
		if (!isLeaving) return document.getElementById(returnId)?.focus();
		await controls.reload();
		document.getElementById(CONTENT_ID)?.focus();
	}

	void count();
</script>

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Content onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug wrap-anywhere">
			{m.assessments_delete_question({ name: assessment.name })}
		</Dialog.Title>
		<Dialog.Description>
			{isBlocked ? m.assessments_delete_blocked() : m.assessments_delete_warning()}
		</Dialog.Description>
		<div role="status" class="font-medium wrap-anywhere empty:hidden">
			{#if isBlocked}
				<p class="sr-only">{m.assessments_delete_blocked()}</p>
			{:else if total === 0}
				<p>{m.assessments_delete_history()}</p>
			{:else if rows}
				<ul>
					{#each rows as row (row.id)}
						<li>{m.assessments_delete_scores(row)}</li>
					{/each}
				</ul>
			{:else if !isUncounted}
				<p>{m.assessments_counting()}</p>
			{/if}
		</div>
		<div role="alert" class="empty:hidden">
			{#if failure}
				<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
			{/if}
		</div>
		<div class="flex flex-wrap justify-end gap-2">
			<Button id="{id}-cancel" variant="outline" onclick={() => changeOpen(false)}>
				{m.action_cancel()}
			</Button>
			{#if isUncounted}
				<Button variant="outline" onclick={retry}>{m.action_retry()}</Button>
			{:else if !isBlocked}
				<Button
					variant="destructive"
					aria-disabled={isPending || total === null}
					class="aria-disabled:opacity-70"
					onclick={confirm}
				>
					{isPending ? m.action_deleting() : m.action_delete()}
				</Button>
			{/if}
		</div>
		<p role="status" class="sr-only">{isPending ? m.action_deleting() : ''}</p>
	</Dialog.Content>
</Dialog.Root>
