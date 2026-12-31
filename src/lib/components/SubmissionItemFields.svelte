<script lang="ts">
	import FileUpload from '#lib/components/FileUpload.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { ITEMS_PER_SUBMISSION, MAXIMUM_FILE_BYTES } from '#lib/file-rules.ts';
	import { formatFileSize } from '#lib/file-size.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { FileView } from '#lib/server/file-store.ts';

	type Kind = 'kept' | 'upload' | 'link';
	type Row = {
		key: number;
		kind: Kind;
		file: FileView | null;
		isUploading: boolean;
		hasProblem: boolean;
		url: string;
		problem: string;
	};
	type Props = {
		sectionId: string;
		legend: string;
		rows: Row[];
		elementId: (row: Row) => string;
		addFileId: string;
		titleId: string;
		onadd: (kind: Kind) => void;
		onremove: (row: Row, name: string) => void;
	};

	let {
		sectionId,
		legend,
		rows = $bindable(),
		elementId,
		addFileId,
		titleId,
		onadd,
		onremove
	}: Readonly<Props> = $props();
</script>

{#snippet removeButton(row: Row, name: string, buttonId?: string)}
	<Button
		id={buttonId}
		variant="ghost"
		class="self-start"
		aria-label={m.action_delete_item({ name })}
		onclick={() => onremove(row, name)}
	>
		{m.action_delete()}
	</Button>
{/snippet}

{#snippet keptFile(row: Row, file: FileView)}
	<div class="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
		<p class="min-w-0 flex-1 basis-40 wrap-anywhere">
			<span class="font-medium">{file.name}</span>
			<span class="text-muted-foreground">{formatFileSize(file.sizeBytes, getLocale())}</span>
		</p>
		{@render removeButton(row, file.name, elementId(row))}
	</div>
{/snippet}

{#snippet upload(row: Row, number: number)}
	{const label = $derived(m.submissions_file_label({ number }))}
	<div class="flex min-w-0 flex-col gap-2">
		<FileUpload
			id={elementId(row)}
			{sectionId}
			{label}
			maximumBytes={MAXIMUM_FILE_BYTES.student}
			bind:file={row.file}
			bind:isUploading={row.isUploading}
			bind:hasProblem={row.hasProblem}
		/>
		{#if rows.length > 1 && !row.file && !row.isUploading && !row.hasProblem}
			{@render removeButton(row, label)}
		{/if}
	</div>
{/snippet}

{#snippet link(row: Row, number: number)}
	{const label = $derived(m.submissions_link_label({ number }))}
	{const inputId = $derived(elementId(row))}
	<div class="flex min-w-0 flex-col gap-2">
		<Label for={inputId}>{label}</Label>
		<Input
			id={inputId}
			type="url"
			bind:value={row.url}
			autocomplete="off"
			aria-invalid={row.problem ? true : undefined}
			aria-describedby={row.problem ? `${inputId}-hint ${inputId}-problem` : `${inputId}-hint`}
		/>
		<p id="{inputId}-hint" class="text-muted-foreground">{m.submissions_link_hint()}</p>
		{#if row.problem}
			<p id="{inputId}-problem" class="text-destructive">{row.problem}</p>
		{/if}
		{@render removeButton(row, label)}
	</div>
{/snippet}

<fieldset class="flex min-w-0 flex-col gap-5">
	<legend
		id={titleId}
		tabindex="-1"
		class="mb-2 rounded-md text-sm leading-none font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
	>
		{legend}
	</legend>
	<p class="text-muted-foreground">
		{m.submissions_choose_hint({ maximum: ITEMS_PER_SUBMISSION })}
	</p>
	{#each rows as row, index (row.key)}
		{#if row.kind === 'link'}
			{@render link(row, index + 1)}
		{:else if row.kind === 'kept' && row.file}
			{@render keptFile(row, row.file)}
		{:else}
			{@render upload(row, index + 1)}
		{/if}
	{/each}
	{#if rows.length < ITEMS_PER_SUBMISSION}
		<div class="flex flex-wrap gap-2">
			<Button id={addFileId} variant="outline" onclick={() => onadd('upload')}>
				{m.submissions_add_file()}
			</Button>
			<Button variant="outline" onclick={() => onadd('link')}>{m.submissions_add_link()}</Button>
		</div>
	{/if}
</fieldset>
