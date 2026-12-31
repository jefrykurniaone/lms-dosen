<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { onDestroy } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { apiRequest, ApiRequestError } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import FileUpload from '#lib/components/FileUpload.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { MAXIMUM_FILE_BYTES } from '#lib/file-rules.ts';
	import { discardUpload, MAXIMUM_TITLE_LENGTH, titleFromFileName } from '#lib/file-upload.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { FileView } from '#lib/server/file-store.ts';

	type Props = { sectionId: string; onsaved: () => Promise<void> };

	let { sectionId, onsaved }: Readonly<Props> = $props();

	const id = $props.id();
	const FAILURES: Record<string, () => string> = {
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		unauthenticated: () => m.failure_session_ended()
	};

	let isOpen = $state(false);
	let isPending = $state(false);
	let isUploading = $state(false);
	let hasProblem = $state(false);
	let isHeld = $state(false);
	let hasSubmitted = $state(false);
	let failure = $state('');
	let title = $state('');
	let suggestedTitle = '';
	let file = $state<FileView | null>(null);

	const missingFile = $derived(
		isUploading ? m.materials_wait_upload() : m.materials_file_required()
	);
	const fileError = $derived(hasSubmitted && !file ? missingFile : '');
	const titleError = $derived(
		hasSubmitted && title.trim() === '' ? m.materials_name_required() : ''
	);
	const notice = $derived(isHeld ? m.files_save_held() : failure);

	function discard() {
		if (file && !isPending) void discardUpload(sectionId, file.id);
		file = null;
	}

	function changeOpen(shouldOpen: boolean) {
		if (isPending) return;
		if (shouldOpen) {
			title = suggestedTitle = failure = '';
			hasSubmitted = isUploading = hasProblem = isHeld = false;
		}
		discard();
		isOpen = shouldOpen;
	}

	function suggestTitle(name: string) {
		if (title.trim() !== '' && title !== suggestedTitle) return;
		title = suggestedTitle = titleFromFileName(name);
	}

	async function explain(error: unknown) {
		const code = failureCode(error);
		const isFileRefused =
			error instanceof ApiRequestError && error.fields.some(({ field }) => field === 'fileId');
		if (!isFileRefused) {
			failure = (FAILURES[code] ?? m.failure_unexpected)();
			return;
		}
		file = null;
		failure = m.materials_file_gone();
		await onsaved();
	}

	async function save(fileId: string) {
		isPending = true;
		try {
			const body = { title: title.trim(), fileId };
			await apiRequest(`/api/sections/${sectionId}/materials`, { method: 'POST', body });
			file = null;
			isOpen = false;
			toast.success(m.materials_saved({ title: body.title }));
			await onsaved();
		} catch (error) {
			await explain(error);
		} finally {
			isPending = false;
		}
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		hasSubmitted = true;
		failure = '';
		isHeld = hasProblem;
		if (!file) return document.getElementById(`${id}-file`)?.focus();
		if (title.trim() === '') return document.getElementById(`${id}-title`)?.focus();
		void save(file.id);
	}

	onDestroy(discard);
</script>

{#snippet form()}
	<form novalidate onsubmit={submit} class="flex min-w-0 flex-col gap-4">
		<FileUpload
			id="{id}-file"
			{sectionId}
			label={m.materials_file_label()}
			maximumBytes={MAXIMUM_FILE_BYTES.lecturer}
			error={fileError}
			bind:file
			bind:isUploading
			bind:hasProblem={
				() => hasProblem,
				(value) => {
					hasProblem = value;
					if (!value) isHeld = false;
				}
			}
			onchosen={suggestTitle}
		/>
		<div class="flex flex-col gap-2">
			<Label for="{id}-title">{m.materials_name_label()}</Label>
			<Input
				id="{id}-title"
				bind:value={title}
				maxlength={MAXIMUM_TITLE_LENGTH}
				autocomplete="off"
				aria-invalid={titleError ? true : undefined}
				aria-describedby={titleError ? `${id}-title-error` : undefined}
			/>
			{#if titleError}
				<p id="{id}-title-error" class="text-destructive">{titleError}</p>
			{/if}
		</div>
		<div role="alert" class="empty:hidden">
			{#if notice}
				<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{notice}</p>
			{/if}
		</div>
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="outline" onclick={() => changeOpen(false)}>{m.action_cancel()}</Button>
			<Button type="submit" aria-disabled={isPending} class="aria-disabled:opacity-70">
				{isPending ? m.action_saving() : m.materials_save()}
			</Button>
		</div>
		<p role="status" class="sr-only">{isPending ? m.action_saving() : ''}</p>
	</form>
{/snippet}

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Trigger>
		{#snippet child({ props })}
			<Button {...props}>
				<PlusIcon aria-hidden="true" />
				{m.materials_add()}
			</Button>
		{/snippet}
	</Dialog.Trigger>
	<Dialog.Content interactOutsideBehavior="ignore">
		<Dialog.Header>
			<Dialog.Title class="pr-8 text-lg">{m.materials_add()}</Dialog.Title>
			<Dialog.Description>{m.materials_add_description()}</Dialog.Description>
		</Dialog.Header>
		{@render form()}
	</Dialog.Content>
</Dialog.Root>
