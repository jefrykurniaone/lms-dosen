<script lang="ts">
	import UploadIcon from '@lucide/svelte/icons/upload';
	import { onDestroy } from 'svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { formatFileSize } from '#lib/file-size.ts';
	import { FILE_FORMATS, MAXIMUM_FILE_NAME_LENGTH } from '#lib/file-rules.ts';
	import {
		chosenFileProblem,
		discardUpload,
		isWorthRetrying,
		startUpload,
		uploadProblemOf,
		type UploadProblem,
		type UploadTask
	} from '#lib/file-upload.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { FileView } from '#lib/server/file-store.ts';

	type Props = {
		id: string;
		sectionId: string;
		label: string;
		maximumBytes: number;
		error?: string;
		file?: FileView | null;
		isUploading?: boolean;
		hasProblem?: boolean;
		onchosen?: (name: string) => void;
	};

	let {
		id,
		sectionId,
		label,
		maximumBytes,
		error = '',
		file = $bindable(null),
		isUploading = $bindable(false),
		hasProblem = $bindable(false),
		onchosen
	}: Readonly<Props> = $props();

	const ACCEPTED = FILE_FORMATS.map((format) => `.${format}`).join(',');

	let input = $state<HTMLInputElement>();
	let chosen = $state<File | null>(null);
	let percent = $state(0);
	let problem = $state<UploadProblem | null>(null);
	let announcement = $state('');
	let task: UploadTask | null = null;

	const shownError = $derived(problem ? '' : error);
	const isRetryable = $derived(problem !== null && isWorthRetrying(problem));
	const maximumSize = $derived(formatFileSize(maximumBytes, getLocale()));
	const shown = $derived.by(() => {
		if (file) return { name: file.name, sizeBytes: file.sizeBytes };
		if (chosen && (isUploading || problem)) return { name: chosen.name, sizeBytes: chosen.size };
		return null;
	});
	const describedBy = $derived.by(() => {
		const refusal = problem ? `${id}-unsaved ${id}-problem` : '';
		return [`${id}-hint`, refusal, shownError ? `${id}-error` : ''].join(' ').trim();
	});

	const PROBLEMS: Record<UploadProblem, () => string> = {
		name_required: () => m.files_problem_name_required(),
		name_too_long: () => m.files_problem_name_too_long({ maximum: MAXIMUM_FILE_NAME_LENGTH }),
		name_invalid: () => m.files_problem_name_invalid(),
		unsupported_format: () => m.files_problem_unsupported_format(),
		empty: () => m.files_problem_empty(),
		too_large: () => m.files_problem_too_large({ size: maximumSize }),
		length_required: () => m.files_problem_length_required(),
		content_mismatch: () => m.files_problem_content_mismatch(),
		daily_limit: () => m.files_problem_daily_limit(),
		storage_full: () => m.files_problem_storage_full(),
		too_slow: () => m.files_problem_too_slow(),
		network: () => m.files_problem_network(),
		session_ended: () => m.failure_session_ended(),
		section_missing: () => m.section_missing_description(),
		unexpected: () => m.failure_unexpected()
	};

	function setProblem(next: UploadProblem | null) {
		problem = next;
		hasProblem = next !== null;
	}

	function focusChooser() {
		document.getElementById(id)?.focus();
	}

	function browse() {
		if (!isUploading) input?.click();
	}

	function dropStored() {
		if (file) void discardUpload(sectionId, file.id);
		file = null;
	}

	function settle() {
		task = null;
		if (document.activeElement?.id === `${id}-cancel`) focusChooser();
		isUploading = false;
	}

	async function upload(picked: File) {
		focusChooser();
		setProblem(null);
		percent = 0;
		isUploading = true;
		announcement = m.files_progress({ name: picked.name });
		const current = startUpload(sectionId, picked, (value) => (percent = value));
		task = current;
		try {
			const stored = await current.result;
			if (!stored || task !== current) return;
			settle();
			file = stored;
			announcement = m.files_uploaded({ name: stored.name });
		} catch (cause) {
			if (task !== current) return;
			settle();
			announcement = '';
			setProblem(uploadProblemOf(cause));
		}
	}

	function choose(picked: File) {
		dropStored();
		chosen = picked;
		announcement = '';
		const refused = chosenFileProblem(picked, maximumBytes);
		setProblem(refused);
		if (refused) return;
		onchosen?.(picked.name);
		void upload(picked);
	}

	function pick() {
		const picked = input?.files?.[0];
		if (input) input.value = '';
		if (picked) choose(picked);
	}

	function reset(message: string) {
		focusChooser();
		chosen = null;
		setProblem(null);
		announcement = message;
	}

	function cancel() {
		task?.cancel();
		task = null;
		reset(m.files_cancelled());
		isUploading = false;
	}

	function remove() {
		dropStored();
		reset(m.files_removed());
	}

	onDestroy(() => task?.cancel());
</script>

{#snippet progress(name: string)}
	<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
		<progress
			value={percent}
			max="100"
			aria-label={m.files_progress({ name })}
			class="h-2 min-w-0 flex-1 basis-40 appearance-none overflow-hidden rounded-full border-0 bg-muted [&::-moz-progress-bar]:bg-brand [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-brand"
		></progress>
		<span class="tabular-nums">{m.files_percent({ percent })}</span>
		<Button id="{id}-cancel" variant="outline" onclick={cancel}>{m.files_cancel_upload()}</Button>
	</div>
{/snippet}

<div role="group" aria-labelledby="{id}-label" class="flex min-w-0 flex-col gap-2">
	<span id="{id}-label" class="text-sm leading-none font-medium">{label}</span>
	<p id="{id}-hint" class="text-muted-foreground">{m.files_hint({ size: maximumSize })}</p>
	{#if shown}
		<p class="wrap-anywhere">
			<span class="font-medium">{shown.name}</span>
			<span class="text-muted-foreground">{formatFileSize(shown.sizeBytes, getLocale())}</span>
		</p>
	{/if}
	{#if isUploading && chosen}
		{@render progress(chosen.name)}
	{/if}
	<div role="alert" class="empty:hidden">
		{#if problem}
			<p id="{id}-problem" class="text-destructive">{PROBLEMS[problem]()}</p>
		{/if}
	</div>
	{#if problem}
		<p id="{id}-unsaved">
			{isRetryable ? m.files_not_saved() : m.files_not_saved_refused()}
		</p>
	{/if}
	{#if shownError}
		<p id="{id}-error" class="text-destructive">{shownError}</p>
	{/if}
	<input bind:this={input} type="file" accept={ACCEPTED} onchange={pick} hidden />
	<div class="flex flex-wrap gap-2">
		<Button
			{id}
			variant="outline"
			aria-disabled={isUploading}
			aria-describedby={describedBy}
			class="aria-disabled:opacity-70"
			onclick={browse}
		>
			<UploadIcon aria-hidden="true" />
			{file ? m.files_replace() : m.files_choose()}
		</Button>
		{#if isRetryable && chosen}
			<Button variant="outline" onclick={() => chosen && upload(chosen)}>{m.action_retry()}</Button>
		{/if}
		{#if file || problem}
			<Button variant="ghost" onclick={remove}>{m.files_remove()}</Button>
		{/if}
	</div>
	<p role="status" class="sr-only">{announcement}</p>
</div>
