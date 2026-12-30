<script lang="ts">
	import CopyIcon from '@lucide/svelte/icons/copy';
	import { apiRequest } from '#lib/api-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentSummary } from '#lib/server/assignments.ts';
	import type { GroupCopy } from '#lib/server/group-copies.ts';

	type Props = {
		sectionId: string;
		assignmentId: string;
		isAvailable: boolean;
		returnId: string;
		failureOf: (error: unknown) => string;
		oncopied: (copy: GroupCopy) => void;
	};

	let { sectionId, assignmentId, isAvailable, returnId, failureOf, oncopied }: Readonly<Props> =
		$props();

	const id = $props.id();

	let isOpen = $state(false);
	let isPending = $state(false);
	let sources = $state<AssignmentSummary[] | null>(null);
	let source = $state('');
	let failure = $state('');
	let isCopied = false;

	async function open() {
		isOpen = true;
		isCopied = false;
		sources = null;
		failure = '';
		try {
			const path = `/api/sections/${sectionId}/assignments`;
			const { assignments } = await apiRequest<{ assignments: AssignmentSummary[] }>(path);
			sources = assignments.filter((other) => other.kind === 'group' && other.id !== assignmentId);
			source = sources[0]?.id ?? '';
		} catch (error) {
			failure = failureOf(error);
		}
	}

	function changeOpen(shouldOpen: boolean) {
		if (!isPending) isOpen = shouldOpen;
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending || !source) return;
		isPending = true;
		failure = '';
		try {
			const path = `/api/sections/${sectionId}/assignments/${assignmentId}/group-copies`;
			const body = { sourceAssignmentId: source };
			const copy = await apiRequest<GroupCopy>(path, { method: 'POST', body });
			isCopied = true;
			isOpen = false;
			oncopied(copy);
		} catch (error) {
			failure = failureOf(error);
		} finally {
			isPending = false;
		}
	}

	function restoreFocus(event: Event) {
		event.preventDefault();
		document.getElementById(isCopied ? returnId : `${id}-open`)?.focus();
	}
</script>

{#if isAvailable}
	<Button id="{id}-open" variant="outline" class="self-start" onclick={open}>
		<CopyIcon aria-hidden="true" />
		{m.groups_copy()}
	</Button>
{/if}

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Content onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug">{m.groups_copy_heading()}</Dialog.Title>
		<Dialog.Description>{m.groups_copy_description()}</Dialog.Description>
		<form class="flex min-w-0 flex-col gap-4" onsubmit={submit}>
			{#if sources?.length}
				<div class="flex flex-col gap-2">
					<Label for="{id}-source">{m.groups_copy_source_label()}</Label>
					<select
						id="{id}-source"
						bind:value={source}
						class="h-9 w-full min-w-0 rounded-md border border-input bg-popover px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
					>
						{#each sources as other (other.id)}
							<option value={other.id}>{other.title}</option>
						{/each}
					</select>
				</div>
			{:else if sources}
				<p>{m.groups_copy_none()}</p>
			{:else if !failure}
				<p role="status" class="text-muted-foreground">{m.session_loading()}</p>
			{/if}
			<div role="alert" class="empty:hidden">
				{#if failure}
					<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
				{/if}
			</div>
			<div class="flex flex-wrap justify-end gap-2">
				<Button variant="outline" onclick={() => changeOpen(false)}>{m.action_cancel()}</Button>
				{#if sources?.length}
					<Button type="submit" aria-disabled={isPending} class="aria-disabled:opacity-70">
						{isPending ? m.groups_copy_pending() : m.groups_copy_confirm()}
					</Button>
				{/if}
			</div>
		</form>
		<p role="status" class="sr-only">{isPending ? m.groups_copy_pending() : ''}</p>
	</Dialog.Content>
</Dialog.Root>
