<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { ApiRequestError } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import FileUpload from '#lib/components/FileUpload.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { ITEMS_PER_SUBMISSION, MAXIMUM_FILE_BYTES } from '#lib/file-rules.ts';
	import { formatFileSize } from '#lib/file-size.ts';
	import { discardUpload } from '#lib/file-upload.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { FileView } from '#lib/server/file-store.ts';
	import type { OwnSubmission, SentItem, SubmissionView } from '#lib/server/submissions.ts';
	import { youtubeLinkOf } from '#lib/youtube-link.ts';

	type Props = {
		sectionId: string;
		submission: SubmissionView | null;
		onsend: (items: SentItem[]) => Promise<{ latest: OwnSubmission; known: string[] } | null>;
		oncancel: () => void;
	};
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

	let { sectionId, submission, onsend, oncancel }: Readonly<Props> = $props();

	const id = $props.id();
	const MESSAGES: Record<string, () => string> = {
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		assignment_not_found: () => m.assignments_missing(),
		unauthenticated: () => m.failure_session_ended()
	};
	let nextKey = 0;

	let rows = $state(untrack(() => (submission ? rowsOf(submission) : [rowOf('upload')])));
	let failure = $state('');
	let isHeld = $state(false);
	let isPending = $state(false);
	let announcement = $state('');
	let isGone = false;

	const failed = $derived(rows.find((row) => row.hasProblem));
	const isUploading = $derived(rows.some((row) => row.isUploading));
	const held = $derived.by(() => {
		if (failed) return m.submissions_held_by_problem();
		return isUploading ? m.submissions_wait_upload() : '';
	});
	const message = $derived(failure || (isHeld ? held : ''));

	const elementId = (row: Row | undefined) => `${id}-item-${row?.key}`;

	function rowOf(kind: Kind, file: FileView | null = null, url = ''): Row {
		nextKey += 1;
		const state = { isUploading: false, hasProblem: false, problem: '' };
		return { key: nextKey, kind, file, url, ...state };
	}

	function rowsOf({ items }: SubmissionView): Row[] {
		return items.map((item) =>
			'file' in item ? rowOf('kept', item.file) : rowOf('link', null, item.url)
		);
	}

	async function focus(target: string) {
		await tick();
		document.getElementById(target)?.focus();
	}

	async function add(kind: Kind) {
		const row = rowOf(kind);
		rows.push(row);
		failure = '';
		await focus(elementId(row));
	}

	async function remove(row: Row, name: string) {
		rows = rows.filter(({ key }) => key !== row.key);
		failure = '';
		announcement = m.submissions_removed({ name });
		await focus(`${id}-add-file`);
	}

	function sendable(): Row[] {
		return rows.filter(({ kind, file }) => kind === 'link' || file !== null);
	}

	function itemOf({ file, url }: Row): SentItem {
		return file ? { fileId: file.id } : { url: youtubeLinkOf(url) ?? url };
	}

	function linkProblem({ kind, url }: Row): string {
		if (kind !== 'link' || youtubeLinkOf(url)) return '';
		return url.trim() === '' ? m.submissions_link_required() : m.submissions_link_invalid();
	}

	function countProblem(count: number): string {
		if (count === 0) return m.submissions_empty();
		const maximum = ITEMS_PER_SUBMISSION;
		return count > maximum ? m.submissions_too_many({ maximum }) : '';
	}

	function keepUnsent(known: string[], latest: SubmissionView | null) {
		const unsent = sendable().filter((row) => {
			if (row.kind === 'upload') return !known.includes(row.file?.id ?? '');
			return row.kind === 'link' && !known.includes(youtubeLinkOf(row.url) ?? row.url);
		});
		const next = [...(latest ? rowsOf(latest) : []), ...unsent];
		rows = next.length > 0 ? next : [rowOf('upload')];
	}

	function discardUploads() {
		for (const { kind, file } of rows) {
			if (kind === 'upload' && file) void discardUpload(sectionId, file.id);
		}
	}

	function changeOf({ submission: latest, group }: OwnSubmission): string {
		if (latest) return m.submissions_changed({ name: latest.submittedBy.name });
		return group ? m.submissions_group_changed({ group: group.name }) : m.submissions_try_again();
	}

	async function showFields({ fields }: ApiRequestError, sent: Row[]) {
		const refused = fields.flatMap(({ field }) => sent[Number(field.split('.')[1])] ?? []);
		for (const row of refused) {
			if (row.kind === 'link') row.problem = m.submissions_link_invalid();
			row.file = null;
		}
		const hasLostFile = refused.some(({ kind }) => kind !== 'link');
		failure = hasLostFile ? m.submissions_file_gone() : m.failure_unexpected();
		rows = rows.filter(({ kind, file }) => kind !== 'kept' || file !== null);
		await focus(elementId(refused[0]));
	}

	async function explain(error: unknown, sent: Row[]) {
		if (error instanceof ApiRequestError && error.fields.length > 0) return showFields(error, sent);
		failure = (MESSAGES[failureCode(error)] ?? m.failure_unexpected)();
	}

	async function send(sent: Row[]) {
		isPending = true;
		try {
			const refused = await onsend(sent.map(itemOf));
			if (!refused) return;
			if (isGone) return discardUploads();
			keepUnsent(refused.known, refused.latest.submission);
			failure = changeOf(refused.latest);
		} catch (error) {
			if (isGone) return discardUploads();
			await explain(error, sent);
		} finally {
			isPending = false;
		}
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		failure = '';
		isHeld = held !== '';
		if (failed) return void focus(elementId(failed));
		if (isUploading) return;
		for (const row of rows) row.problem = linkProblem(row);
		const wrong = rows.find(({ problem }) => problem);
		if (wrong) return void focus(elementId(wrong));
		const sent = sendable();
		failure = countProblem(sent.length);
		if (!failure) void send(sent);
	}

	$effect(() => {
		if (held === '') isHeld = false;
	});

	onDestroy(() => {
		isGone = true;
		if (!isPending) discardUploads();
	});
</script>

{#snippet removeButton(row: Row, name: string, buttonId?: string)}
	<Button
		id={buttonId}
		variant="ghost"
		class="self-start"
		aria-label={m.action_delete_item({ name })}
		onclick={() => remove(row, name)}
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

<form novalidate onsubmit={submit} class="flex min-w-0 flex-col gap-5">
	<fieldset class="flex min-w-0 flex-col gap-5">
		<legend class="mb-2 text-sm leading-none font-medium">
			{submission ? m.submissions_replace() : m.submissions_choose()}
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
				<Button id="{id}-add-file" variant="outline" onclick={() => add('upload')}>
					{m.submissions_add_file()}
				</Button>
				<Button variant="outline" onclick={() => add('link')}>{m.submissions_add_link()}</Button>
			</div>
		{/if}
	</fieldset>
	<div role="alert" class="empty:hidden">
		{#if message}
			<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{message}</p>
		{/if}
	</div>
	<p id="{id}-unsent">
		{submission ? m.submissions_unsent_replacement() : m.submissions_unsent()}
	</p>
	<div class="flex flex-wrap gap-2">
		<Button
			type="submit"
			aria-disabled={isUploading || isPending}
			aria-describedby="{id}-unsent"
			class="aria-disabled:opacity-70"
		>
			{isPending ? m.submissions_sending() : m.submissions_send()}
		</Button>
		{#if submission}
			<Button variant="outline" onclick={oncancel}>{m.action_cancel()}</Button>
		{/if}
	</div>
	<p role="status" class="sr-only">{isPending ? m.submissions_sending() : announcement}</p>
</form>
