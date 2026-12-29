<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { EnrollmentView } from '#lib/server/enrollments.ts';

	type Props = {
		sectionId: string;
		enrollment: EnrollmentView;
		headingId: string;
		onchanged: () => void;
	};

	let { sectionId, enrollment, headingId, onchanged }: Readonly<Props> = $props();

	const FAILURES: Record<string, () => string> = {
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		unauthenticated: () => m.failure_session_ended()
	};

	let isOpen = $state(true);
	let isPending = $state(false);
	let isRemoved = $state(false);
	let failure = $state('');

	function changeOpen(shouldOpen: boolean) {
		if (!isPending) isOpen = shouldOpen;
	}

	async function confirm() {
		if (isPending) return;
		isPending = true;
		failure = '';
		try {
			await apiRequest(`/api/sections/${sectionId}/enrollments/${enrollment.id}`, {
				method: 'PATCH',
				body: { status: 'removed' }
			});
			isRemoved = true;
			isOpen = false;
			toast.success(m.student_removed(enrollment.student));
			onchanged();
		} catch (error) {
			failure = (FAILURES[failureCode(error)] ?? m.failure_unexpected)();
		} finally {
			isPending = false;
		}
	}

	function restoreFocus(event: Event) {
		if (!isRemoved) return;
		event.preventDefault();
		document.getElementById(headingId)?.focus();
	}
</script>

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Content aria-describedby={undefined} onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug wrap-anywhere">
			{m.remove_question(enrollment.student)}
		</Dialog.Title>
		<p>{m.remove_warning()}</p>
		<div role="alert" class="empty:hidden">
			{#if failure}
				<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
			{/if}
		</div>
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="outline" onclick={() => changeOpen(false)}>{m.action_cancel()}</Button>
			<Button
				variant="destructive"
				aria-disabled={isPending}
				class="aria-disabled:opacity-70"
				onclick={confirm}
			>
				{isPending ? m.remove_pending() : m.student_remove()}
			</Button>
		</div>
		<p role="status" class="sr-only">{isPending ? m.remove_pending() : ''}</p>
	</Dialog.Content>
</Dialog.Root>
