<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { MaterialView } from '#lib/server/materials.ts';

	type Props = {
		sectionId: string;
		material: MaterialView;
		headingId: string;
		onchanged: () => Promise<void>;
	};

	let { sectionId, material, headingId, onchanged }: Readonly<Props> = $props();

	const FAILURES: Record<string, () => string> = {
		material_not_found: () => m.materials_gone(),
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		unauthenticated: () => m.failure_session_ended()
	};

	let isOpen = $state(true);
	let isPending = $state(false);
	let isGone = false;
	let failure = $state('');

	function changeOpen(shouldOpen: boolean) {
		if (!isPending) isOpen = shouldOpen;
	}

	async function confirm() {
		if (isPending) return;
		isPending = true;
		failure = '';
		try {
			await apiRequest(`/api/sections/${sectionId}/materials/${material.id}`, {
				method: 'DELETE'
			});
			isGone = true;
			isOpen = false;
			toast.success(m.materials_deleted({ title: material.title }));
			await onchanged();
		} catch (error) {
			const code = failureCode(error);
			failure = (FAILURES[code] ?? m.failure_unexpected)();
			if (code !== 'material_not_found') return;
			isGone = true;
			await onchanged();
		} finally {
			isPending = false;
		}
	}

	function restoreFocus(event: Event) {
		if (!isGone) return;
		event.preventDefault();
		document.getElementById(headingId)?.focus();
	}
</script>

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Content onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug wrap-anywhere">
			{m.materials_delete_question({ title: material.title })}
		</Dialog.Title>
		<Dialog.Description>{m.materials_delete_warning()}</Dialog.Description>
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
				{isPending ? m.action_deleting() : m.action_delete()}
			</Button>
		</div>
		<p role="status" class="sr-only">{isPending ? m.action_deleting() : ''}</p>
	</Dialog.Content>
</Dialog.Root>
