<script lang="ts">
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import { toast } from 'svelte-sonner';
	import { resolve } from '$app/paths';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentView } from '#lib/server/assignments.ts';

	type Props = {
		sectionId: string;
		assignment: AssignmentView;
		onchanged: (assignment: AssignmentView) => void;
	};

	let { sectionId, assignment, onchanged }: Readonly<Props> = $props();

	const id = $props.id();
	const UNTIL_CLOSED = { duration: Number.POSITIVE_INFINITY };
	const FAILURES: Record<string, () => string> = {
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		assignment_not_found: () => m.assignments_missing(),
		unauthenticated: () => m.failure_session_ended()
	};

	let isConfirming = $state(false);
	let isPending = $state(false);
	let failure = $state('');

	const isClosed = $derived(assignment.closedAt !== null);

	async function setClosed(shouldClose: boolean) {
		if (isPending) return;
		isPending = true;
		failure = '';
		try {
			const path = `/api/sections/${sectionId}/assignments/${assignment.id}`;
			const answer = await apiRequest<{ assignment: AssignmentView }>(path, {
				method: 'PATCH',
				body: { isClosed: shouldClose }
			});
			isConfirming = false;
			onchanged(answer.assignment);
			const done = shouldClose ? m.assignments_closed_done : m.assignments_reopened;
			toast.success(done({ title: answer.assignment.title }));
		} catch (error) {
			failure = (FAILURES[failureCode(error)] ?? m.failure_unexpected)();
			if (!shouldClose) toast.error(failure, { ...UNTIL_CLOSED, id });
		} finally {
			isPending = false;
		}
	}

	function toggle() {
		if (isClosed) return void setClosed(false);
		failure = '';
		isConfirming = true;
	}

	function changeConfirming(shouldOpen: boolean) {
		if (!isPending) isConfirming = shouldOpen;
	}

	function restoreFocus(event: Event) {
		event.preventDefault();
		document.getElementById(`${id}-state`)?.focus();
	}
</script>

<div class="flex flex-wrap gap-2 border-t pt-4">
	<Button
		variant="outline"
		href={resolve('/sections/[sectionId]/assignments/[assignmentId]/edit', {
			sectionId,
			assignmentId: assignment.id
		})}
	>
		<PencilIcon aria-hidden="true" />
		{m.assignments_edit()}
	</Button>
	<Button
		id="{id}-state"
		variant="outline"
		aria-disabled={isPending}
		class="aria-disabled:opacity-70"
		onclick={toggle}
	>
		{isClosed ? m.assignments_reopen() : m.assignments_close()}
	</Button>
</div>

<Dialog.Root bind:open={() => isConfirming, changeConfirming}>
	<Dialog.Content aria-describedby={undefined} onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug wrap-anywhere">
			{m.assignments_close_question({ title: assignment.title })}
		</Dialog.Title>
		<p>{m.assignments_close_warning()}</p>
		<div role="alert" class="empty:hidden">
			{#if failure}
				<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
			{/if}
		</div>
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="outline" onclick={() => changeConfirming(false)}>{m.action_cancel()}</Button>
			<Button
				aria-disabled={isPending}
				class="aria-disabled:opacity-70"
				onclick={() => setClosed(true)}
			>
				{isPending ? m.assignments_closing() : m.assignments_close()}
			</Button>
		</div>
		<p role="status" class="sr-only">{isPending ? m.assignments_closing() : ''}</p>
	</Dialog.Content>
</Dialog.Root>
