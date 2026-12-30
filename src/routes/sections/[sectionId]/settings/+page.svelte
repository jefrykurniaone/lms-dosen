<script lang="ts">
	import { getContext } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';

	const id = $props.id();
	const MAXIMUM_NAME_LENGTH = 30;
	const FAILURES: Record<string, () => string> = {
		already_exists: () => m.section_name_taken(),
		in_use: () => m.section_in_use(),
		section_not_found: () => m.section_missing_description(),
		network_error: () => m.failure_network(),
		unauthenticated: () => m.failure_session_ended()
	};

	const session = getSessionState();
	const opened = getContext<{ section: SectionView | null; readonly label: string }>(
		'opened-section'
	);
	const list = getContext<{ reload: () => Promise<void> } | undefined>('section-list');

	let nameInput = $state<HTMLInputElement | null>(null);
	let isPending = $state(false);
	let isRemovalOpen = $state(false);
	let nameError = $state('');
	let removalError = $state('');
	let name = $derived(opened.section?.name ?? '');

	function explain(error: unknown): string {
		return (FAILURES[failureCode(error)] ?? m.failure_unexpected)();
	}

	async function rename(event: SubmitEvent) {
		event.preventDefault();
		if (isPending || !opened.section) return;
		nameError = name.trim() === '' ? m.section_name_required() : '';
		if (nameError) return nameInput?.focus();

		isPending = true;
		try {
			const path = `/api/sections/${opened.section.id}`;
			const { section } = await apiRequest<{ section: SectionView }>(path, {
				method: 'PATCH',
				body: { name }
			});
			opened.section = section;
			toast.success(m.saved({ name: section.name }));
			await list?.reload();
		} catch (error) {
			nameError = explain(error);
			nameInput?.focus();
		} finally {
			isPending = false;
		}
	}

	async function confirmRemoval({ id: sectionId, name: removedName }: SectionView) {
		if (isPending) return;
		isPending = true;
		removalError = '';
		try {
			await apiRequest(`/api/sections/${sectionId}`, { method: 'DELETE' });
			isRemovalOpen = false;
			toast.success(m.deleted({ name: removedName }));
			await goto(resolve('/'), { replace: true });
		} catch (error) {
			removalError = explain(error);
		} finally {
			isPending = false;
		}
	}

	if (session.user?.role !== 'lecturer') {
		const sectionId = String(page.params.sectionId);
		void goto(resolve('/sections/[sectionId]', { sectionId }), { replace: true });
	}
</script>

<svelte:head>
	<title>{m.section_settings_title({ name: opened.label })}</title>
</svelte:head>

{#snippet removal(section: SectionView)}
	<Dialog.Root bind:open={isRemovalOpen} onOpenChange={() => (removalError = '')}>
		<Dialog.Trigger>
			{#snippet child({ props })}
				<Button {...props} variant="destructive" class="mt-3">{m.section_delete()}</Button>
			{/snippet}
		</Dialog.Trigger>
		<Dialog.Content>
			<Dialog.Header>
				<Dialog.Title class="pr-8 text-lg wrap-anywhere">
					{m.delete_question({
						name: m.section_label({
							course: section.course.name,
							program: section.program.name,
							name: section.name
						})
					})}
				</Dialog.Title>
				<Dialog.Description>{m.delete_warning()}</Dialog.Description>
			</Dialog.Header>
			<div role="alert" class="empty:hidden">
				{#if removalError}
					<p class="rounded-md border border-destructive px-3 py-2 text-destructive">
						{removalError}
					</p>
				{/if}
			</div>
			<div class="flex flex-wrap justify-end gap-2">
				<Button variant="outline" onclick={() => (isRemovalOpen = false)}>
					{m.action_cancel()}
				</Button>
				<Button
					variant="destructive"
					aria-disabled={isPending}
					onclick={() => confirmRemoval(section)}
				>
					{isPending ? m.action_deleting() : m.action_delete()}
				</Button>
			</div>
		</Dialog.Content>
	</Dialog.Root>
{/snippet}

{#if opened.section && session.user?.role === 'lecturer'}
	<form novalidate onsubmit={rename} class="flex max-w-md flex-col gap-2 px-4 py-5">
		<h2 class="mb-1 font-semibold">{m.section_rename()}</h2>
		<Label for="{id}-name">{m.section_name_label()}</Label>
		<div class="flex gap-2">
			<Input
				id="{id}-name"
				bind:ref={nameInput}
				bind:value={name}
				maxlength={MAXIMUM_NAME_LENGTH}
				autocomplete="off"
				aria-invalid={nameError ? true : undefined}
				aria-describedby={nameError ? `${id}-name-error` : undefined}
			/>
			<Button type="submit" aria-disabled={isPending} class="aria-disabled:opacity-70">
				{m.action_save()}
			</Button>
		</div>
		<div role="alert">
			{#if nameError}
				<p id="{id}-name-error" class="text-sm text-destructive">{nameError}</p>
			{/if}
		</div>
	</form>
	<section aria-labelledby="{id}-delete" class="border-t px-4 py-5">
		<h2 id="{id}-delete" class="font-semibold">{m.section_delete()}</h2>
		<p class="mt-1 text-muted-foreground">{m.section_delete_description()}</p>
		{@render removal(opened.section)}
	</section>
{/if}
