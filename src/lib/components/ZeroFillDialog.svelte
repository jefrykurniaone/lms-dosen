<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { m } from '#lib/paraglide/messages.js';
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
	let failure = $state('');

	const emptyCount = $derived(emptyCountOf(sheet, assessment.id));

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
		if (isPending) return;
		isPending = true;
		failure = '';
		try {
			await controls.queue.settled();
			const path = `/api/sections/${controls.sectionId}/assessments/${assessment.id}/zero-fills`;
			const answer = await apiRequest<{ filledStudents: number }>(path, {
				method: 'POST',
				body: {}
			});
			isOpen = false;
			toast.success(
				m.assessments_zero_done({ name: assessment.name, count: answer.filledStudents })
			);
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
</script>

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Content onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug wrap-anywhere">
			{m.assessments_zero_question({ name: assessment.name })}
		</Dialog.Title>
		<Dialog.Description class="wrap-anywhere">
			{m.assessments_zero_warning({ count: emptyCount })}
		</Dialog.Description>
		{#if assessment.assignmentId !== null}
			<p>{m.assessments_zero_lock()}</p>
		{/if}
		<div role="alert" class="empty:hidden">
			{#if failure}
				<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
			{/if}
		</div>
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="outline" onclick={() => changeOpen(false)}>{m.action_cancel()}</Button>
			<Button aria-disabled={isPending} class="aria-disabled:opacity-70" onclick={confirm}>
				{isPending ? m.assessments_zero_filling() : m.assessments_zero_action()}
			</Button>
		</div>
		<p role="status" class="sr-only">{isPending ? m.assessments_zero_filling() : ''}</p>
	</Dialog.Content>
</Dialog.Root>
