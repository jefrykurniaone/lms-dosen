<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { readParallelSheets } from '#lib/scoring/parallel-sheets.ts';
	import type { ScoreControls } from '#lib/scoring/score-queue.ts';
	import {
		emptyCountOf,
		type AssessmentColumn,
		type ScoreSheet
	} from '#lib/scoring/score-sheet.ts';

	type Props = {
		sheet: ScoreSheet;
		assessment: AssessmentColumn;
		controls: ScoreControls;
		returnId: string;
	};
	type Row = { id: string; name: string; count: number };

	let { sheet, assessment, controls, returnId }: Readonly<Props> = $props();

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
	let isUncounted = $state(false);
	let failure = $state('');

	const isWithdrawal = $derived(assessment.publishedAt !== null);
	const isReady = $derived(isWithdrawal || rows !== null);
	const label = $derived(isWithdrawal ? m.assessments_withdraw() : m.assessments_publish());
	const pendingLabel = $derived(
		isWithdrawal ? m.assessments_withdrawing() : m.assessments_publishing()
	);
	const question = $derived(
		isWithdrawal
			? m.assessments_withdraw_question({ name: assessment.name })
			: m.assessments_publish_question({ name: assessment.name })
	);
	const warning = $derived(isWithdrawal ? withdrawalWarning() : m.assessments_publish_warning());

	function withdrawalWarning(): string {
		const names = sheet.parallelSections.map(({ name }) => name);
		return m.assessments_withdraw_warning({
			names: new Intl.ListFormat(getLocale()).format(names)
		});
	}

	async function count() {
		rows = null;
		isUncounted = false;
		failure = '';
		try {
			await controls.queue.settled();
			const listed = await readParallelSheets(sheet.parallelSections);
			rows = listed.map(({ section, sheet: other }) => ({
				...section,
				count: emptyCountOf(other, assessment.id)
			}));
		} catch (error) {
			isUncounted = true;
			failure = (FAILURES[failureCode(error)] ?? m.assessments_count_failed)();
		}
	}

	function changeOpen(shouldOpen: boolean) {
		if (!isPending) isOpen = shouldOpen;
	}

	function refuse(error: unknown) {
		const code = failureCode(error);
		if (code !== GONE) {
			failure = (FAILURES[code] ?? m.failure_unexpected)();
			return;
		}
		isLeaving = true;
		isOpen = false;
		toast.error(m.assessments_gone(), { duration: Number.POSITIVE_INFINITY });
	}

	async function confirm() {
		if (isPending || !isReady) return;
		isPending = true;
		failure = '';
		const done = isWithdrawal ? m.assessments_withdrawn_done : m.assessments_published_done;
		const message = done({ name: assessment.name });
		try {
			const path = `/api/sections/${controls.sectionId}/assessments/${assessment.id}`;
			await apiRequest(path, { method: 'PATCH', body: { isPublished: !isWithdrawal } });
			isOpen = false;
			toast.success(message);
			await controls.reload();
		} catch (error) {
			refuse(error);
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

	$effect(() => {
		if (!isWithdrawal) void count();
	});
</script>

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Content onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug wrap-anywhere">{question}</Dialog.Title>
		<Dialog.Description class="wrap-anywhere">{warning}</Dialog.Description>
		<div role="status" class="font-medium wrap-anywhere empty:hidden">
			{#if rows}
				<ul>
					{#each rows as row (row.id)}
						<li>{m.assessments_unscored_students(row)}</li>
					{/each}
				</ul>
			{:else if !isWithdrawal && !isUncounted}
				<p>{m.assessments_counting()}</p>
			{/if}
		</div>
		<div role="alert" class="empty:hidden">
			{#if failure}
				<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
			{/if}
		</div>
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="outline" onclick={() => changeOpen(false)}>{m.action_cancel()}</Button>
			{#if isUncounted}
				<Button variant="outline" onclick={count}>{m.action_retry()}</Button>
			{:else}
				<Button
					aria-disabled={isPending || !isReady}
					class="aria-disabled:opacity-70"
					onclick={confirm}
				>
					{isPending ? pendingLabel : label}
				</Button>
			{/if}
		</div>
		<p role="status" class="sr-only">{isPending ? pendingLabel : ''}</p>
	</Dialog.Content>
</Dialog.Root>
