<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentView } from '#lib/server/assignments.ts';
	import type { StatusList } from '#lib/server/submission-status.ts';

	type Props = { sectionId: string; assignment: AssignmentView; returnId: string };

	let { sectionId, assignment, returnId }: Readonly<Props> = $props();

	const CONTENT_ID = 'content';
	const GONE = 'assignment_not_found';
	const FAILURES: Record<string, () => string> = {
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		unauthenticated: () => m.failure_session_ended()
	};

	let isOpen = $state(true);
	let isPending = $state(false);
	let isLeaving = false;
	let count = $state<number | null>(null);
	let isUncounted = $state(false);
	let failure = $state('');

	const address = $derived(`/api/sections/${sectionId}/assignments/${assignment.id}`);

	function changeOpen(shouldOpen: boolean) {
		if (!isPending) isOpen = shouldOpen;
	}

	async function leave(message: string) {
		const list = resolve('/sections/[sectionId]/assignments', { sectionId });
		isLeaving = true;
		isOpen = false;
		await goto(list, { replace: true });
		document.getElementById(CONTENT_ID)?.focus();
		toast.success(message);
	}

	async function refuse(error: unknown) {
		const code = failureCode(error);
		if (code === GONE) return leave(m.assignments_already_gone({ title: assignment.title }));
		failure = (FAILURES[code] ?? m.failure_unexpected)();
	}

	async function recount() {
		count = null;
		isUncounted = false;
		try {
			const listed = await apiRequest<StatusList>(`${address}/submissions`);
			count = listed.submissionCount;
		} catch (error) {
			isUncounted = true;
			await refuse(error);
		}
	}

	async function retry() {
		failure = '';
		await recount();
	}

	async function confirm() {
		if (isPending || count === null) return;
		isPending = true;
		failure = '';
		const done = m.assignments_deleted({ title: assignment.title });
		try {
			await apiRequest(`${address}?submissionCount=${count}`, { method: 'DELETE' });
			await leave(done);
		} catch (error) {
			if (failureCode(error) !== 'submissions_changed') return await refuse(error);
			failure = m.assignments_delete_changed();
			await recount();
		} finally {
			isPending = false;
		}
	}

	function restoreFocus(event: Event) {
		event.preventDefault();
		if (!isLeaving) document.getElementById(returnId)?.focus();
	}

	void recount();
</script>

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Content onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug wrap-anywhere">
			{m.assignments_delete_question({ title: assignment.title })}
		</Dialog.Title>
		<Dialog.Description>{m.assignments_delete_warning()}</Dialog.Description>
		<p role="status" class="font-medium empty:hidden">
			{#if count !== null}
				{m.assignments_delete_submissions({ count })}
			{:else if !isUncounted}
				{m.assignments_delete_counting()}
			{/if}
		</p>
		<div role="alert" class="empty:hidden">
			{#if failure}
				<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
			{/if}
		</div>
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="outline" onclick={() => changeOpen(false)}>{m.action_cancel()}</Button>
			{#if isUncounted}
				<Button variant="outline" onclick={retry}>{m.action_retry()}</Button>
			{/if}
			<Button
				variant="destructive"
				aria-disabled={isPending || count === null}
				class="aria-disabled:opacity-70"
				onclick={confirm}
			>
				{isPending ? m.action_deleting() : m.action_delete()}
			</Button>
		</div>
		<p role="status" class="sr-only">{isPending ? m.action_deleting() : ''}</p>
	</Dialog.Content>
</Dialog.Root>
