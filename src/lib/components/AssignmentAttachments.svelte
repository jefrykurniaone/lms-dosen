<script lang="ts">
	import { tick } from 'svelte';
	import FileUpload from '#lib/components/FileUpload.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { ATTACHMENTS_PER_ASSIGNMENT, MAXIMUM_FILE_BYTES } from '#lib/file-rules.ts';
	import { formatFileSize } from '#lib/file-size.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { FileView } from '#lib/server/file-store.ts';

	type Slot = { id: number; file: FileView | null; isUploading: boolean; hasProblem: boolean };
	type Props = {
		id: string;
		sectionId: string;
		kept: FileView[];
		slots: Slot[];
		error: string;
		errorSlot: number;
	};

	let {
		id,
		sectionId,
		kept = $bindable(),
		slots = $bindable(),
		error,
		errorSlot
	}: Readonly<Props> = $props();

	let announcement = $state('');

	const shownSlots = $derived.by(() => {
		const lastBusy = slots.findLastIndex((slot) => slot.file !== null || slot.isUploading);
		const lastFailed = slots.findLastIndex((slot) => slot.hasProblem);
		const wanted = Math.max(lastBusy + 2, lastFailed + 1);
		return slots.slice(0, Math.min(ATTACHMENTS_PER_ASSIGNMENT - kept.length, wanted));
	});

	async function removeKept({ id: fileId, name }: FileView) {
		kept = kept.filter((file) => file.id !== fileId);
		announcement = m.assignments_attachment_removed({ name });
		await tick();
		document.getElementById(`${id}-attachment-0`)?.focus();
	}
</script>

<fieldset class="flex min-w-0 flex-col gap-3">
	<legend class="mb-2 text-sm leading-none font-medium">
		{m.assignments_attachments_heading()}
	</legend>
	<p class="text-muted-foreground">
		{m.assignments_attachments_hint({ maximum: ATTACHMENTS_PER_ASSIGNMENT })}
	</p>
	{#each kept as file (file.id)}
		<div class="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
			<p class="min-w-0 flex-1 basis-40 wrap-anywhere">
				<span class="font-medium">{file.name}</span>
				<span class="text-muted-foreground">{formatFileSize(file.sizeBytes, getLocale())}</span>
			</p>
			<Button
				variant="ghost"
				aria-label={m.action_delete_item({ name: file.name })}
				onclick={() => removeKept(file)}
			>
				{m.action_delete()}
			</Button>
		</div>
	{/each}
	{#each shownSlots as slot, index (slot.id)}
		<FileUpload
			id="{id}-attachment-{index}"
			{sectionId}
			label={m.assignments_attachment_label({ number: kept.length + index + 1 })}
			maximumBytes={MAXIMUM_FILE_BYTES.lecturer}
			error={index === errorSlot ? error : ''}
			bind:file={slot.file}
			bind:isUploading={slot.isUploading}
			bind:hasProblem={slot.hasProblem}
		/>
	{/each}
	<p role="status" class="sr-only">{announcement}</p>
</fieldset>
