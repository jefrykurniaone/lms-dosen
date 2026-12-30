<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { apiRequest, ApiRequestError } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import FileUpload from '#lib/components/FileUpload.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { ATTACHMENTS_PER_ASSIGNMENT, MAXIMUM_FILE_BYTES } from '#lib/file-rules.ts';
	import { formatFileSize } from '#lib/file-size.ts';
	import { discardUpload, MAXIMUM_TITLE_LENGTH } from '#lib/file-upload.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { AssignmentView } from '#lib/server/assignments.ts';
	import type { AssignmentKind } from '#lib/server/db/coursework-schema.ts';
	import type { FileView } from '#lib/server/file-store.ts';
	import { endOfWibMinute, wibMinuteOf } from '#lib/wib-time.ts';

	type Props = { sectionId: string; assignment?: AssignmentView };
	type Field = 'title' | 'instructions' | 'kind' | 'dueAt' | 'attachmentFileIds';
	type Slot = { file: FileView | null; isUploading: boolean };
	type Answer = { assignment: AssignmentView };

	let { sectionId, assignment }: Readonly<Props> = $props();

	const id = $props.id();
	const saved = untrack(() => assignment);
	const KINDS: [AssignmentKind, () => string][] = [
		['individual', () => m.assignments_kind_individual()],
		['group', () => m.assignments_kind_group()]
	];
	const FIELDS: Field[] = ['title', 'instructions', 'kind', 'dueAt', 'attachmentFileIds'];
	const MESSAGES: Record<string, () => string> = {
		'title.required': () => m.assignments_title_required(),
		'title.too_long': () => m.assignments_title_too_long(),
		'instructions.too_long': () => m.assignments_instructions_too_long(),
		'kind.assignment_has_submissions': () => m.assignments_kind_locked(),
		'dueAt.required': () => m.assignments_due_required(),
		'dueAt.invalid': () => m.assignments_due_invalid(),
		'dueAt.not_future': () => m.assignments_due_past(),
		'attachmentFileIds.uploading': () => m.assignments_wait_upload(),
		'attachmentFileIds.unavailable': () => m.assignments_file_gone(),
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		assignment_not_found: () => m.assignments_missing(),
		unauthenticated: () => m.failure_session_ended()
	};

	let title = $state(saved?.title ?? '');
	let instructions = $state(saved?.instructions ?? '');
	let kind = $state<AssignmentKind>(saved?.kind ?? 'individual');
	let due = $state(saved ? wibMinuteOf(new Date(saved.dueAt)) : '');
	let kept = $state(saved?.attachments ?? []);
	let slots = $state<Slot[]>(
		Array.from({ length: ATTACHMENTS_PER_ASSIGNMENT }, () => ({ file: null, isUploading: false }))
	);
	let problems = $state<Partial<Record<string, string>>>({});
	let failure = $state('');
	let announcement = $state('');
	let isPending = $state(false);
	let isGone = false;

	const uploadingSlot = $derived(slots.findIndex((slot) => slot.isUploading));
	const isUploading = $derived(uploadingSlot >= 0);
	const problemSlot = $derived(Math.max(0, uploadingSlot));
	const shownSlots = $derived.by(() => {
		const lastBusy = slots.findLastIndex((slot) => slot.file !== null || slot.isUploading);
		return slots.slice(0, Math.min(ATTACHMENTS_PER_ASSIGNMENT - kept.length, lastBusy + 2));
	});

	function messageOf(field: Field): string {
		const code = problems[field];
		if (!code || (code === 'uploading' && !isUploading)) return '';
		return (MESSAGES[`${field}.${code}`] ?? m.failure_unexpected)();
	}

	function ariaOf(field: Field, hint = '') {
		const problem = messageOf(field) ? `${id}-${field}-problem` : '';
		return {
			'aria-invalid': problem ? (true as const) : undefined,
			'aria-describedby': [hint, problem].join(' ').trim() || undefined
		};
	}

	async function focusProblem() {
		await tick();
		const field = FIELDS.find((name) => problems[name]);
		if (!field) return;
		const suffixes: Partial<Record<Field, string>> = {
			kind: `kind-${kind}`,
			attachmentFileIds: `attachment-${problemSlot}`
		};
		document.getElementById(`${id}-${suffixes[field] ?? field}`)?.focus();
	}

	async function removeKept({ id: fileId, name }: FileView) {
		kept = kept.filter((file) => file.id !== fileId);
		announcement = m.assignments_attachment_removed({ name });
		await tick();
		document.getElementById(`${id}-attachment-0`)?.focus();
	}

	function discardUploads() {
		for (const slot of slots) {
			if (slot.file) void discardUpload(sectionId, slot.file.id);
			slot.file = null;
		}
	}

	async function reloadKept() {
		if (!saved) return;
		const path = `/api/sections/${sectionId}/assignments/${saved.id}`;
		const { assignment: latest } = await apiRequest<Answer>(path);
		kept = kept.filter((file) => latest.attachments.some((other) => other.id === file.id));
	}

	async function explain(error: unknown) {
		const code = failureCode(error);
		const fields = error instanceof ApiRequestError ? error.fields : [];
		problems = Object.fromEntries(fields.map((refused) => [refused.field, refused.code]));
		if (code === 'assignment_has_submissions') problems = { kind: code };
		if (!FIELDS.some((field) => problems[field])) {
			failure = (MESSAGES[code] ?? m.failure_unexpected)();
			return;
		}
		if (problems.attachmentFileIds === 'unavailable') {
			discardUploads();
			await reloadKept().catch((cause: unknown) => {
				failure = (MESSAGES[failureCode(cause)] ?? m.failure_unexpected)();
			});
		}
		await focusProblem();
	}

	function bodyOf() {
		const attached = [...kept, ...slots.flatMap((slot) => slot.file ?? [])];
		const dueAt = endOfWibMinute(due);
		return { title, instructions, kind, dueAt, attachmentFileIds: attached.map((file) => file.id) };
	}

	function detailOf(assignmentId: string) {
		const route = '/sections/[sectionId]/assignments/[assignmentId]';
		return resolve(route, { sectionId, assignmentId });
	}

	async function save() {
		isPending = true;
		const list = `/api/sections/${sectionId}/assignments`;
		const path = saved ? `${list}/${saved.id}` : list;
		const method = saved ? 'PATCH' : 'POST';
		try {
			const options = { method, body: bodyOf() } as const;
			const { assignment: stored } = await apiRequest<Answer>(path, options);
			for (const slot of slots) slot.file = null;
			toast.success(m.assignments_saved({ title: stored.title }));
			if (!isGone) await goto(detailOf(stored.id), { replace: true });
		} catch (error) {
			await explain(error);
		} finally {
			isPending = false;
		}
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		failure = '';
		problems = {
			title: title.trim() === '' ? 'required' : undefined,
			dueAt: due === '' ? 'required' : undefined,
			attachmentFileIds: isUploading ? 'uploading' : undefined
		};
		if (FIELDS.some((field) => problems[field])) return void focusProblem();
		void save();
	}

	onDestroy(() => {
		isGone = true;
		if (!isPending) discardUploads();
	});
</script>

{#snippet problem(field: Field)}
	{#if messageOf(field)}
		<p id="{id}-{field}-problem" class="text-destructive">{messageOf(field)}</p>
	{/if}
{/snippet}

<form novalidate onsubmit={submit} class="flex min-w-0 flex-col gap-5">
	<div class="flex flex-col gap-2">
		<Label for="{id}-title">{m.assignments_name_label()}</Label>
		<Input
			id="{id}-title"
			bind:value={title}
			maxlength={MAXIMUM_TITLE_LENGTH}
			autocomplete="off"
			{...ariaOf('title')}
		/>
		{@render problem('title')}
	</div>
	<div class="flex flex-col gap-2">
		<Label for="{id}-instructions">{m.assignments_instructions_label()}</Label>
		<Textarea
			id="{id}-instructions"
			bind:value={instructions}
			{...ariaOf('instructions', `${id}-instructions-hint`)}
		/>
		<p id="{id}-instructions-hint" class="text-muted-foreground">
			{m.assignments_instructions_hint()}
		</p>
		{@render problem('instructions')}
	</div>
	<fieldset class="flex flex-col gap-1">
		<legend class="mb-2 text-sm leading-none font-medium">{m.assignments_kind_label()}</legend>
		{#each KINDS as [option, label] (option)}
			<label class="flex min-h-6 items-center gap-2">
				<input
					type="radio"
					id="{id}-kind-{option}"
					value={option}
					bind:group={kind}
					class="size-4 accent-brand"
					{...ariaOf('kind')}
				/>
				{label()}
			</label>
		{/each}
		{@render problem('kind')}
	</fieldset>
	<div class="flex flex-col gap-2">
		<Label for="{id}-dueAt">{m.assignments_due_label()}</Label>
		<Input
			id="{id}-dueAt"
			type="datetime-local"
			bind:value={due}
			{...ariaOf('dueAt', `${id}-dueAt-hint`)}
		/>
		<p id="{id}-dueAt-hint" class="text-muted-foreground">{m.assignments_due_hint()}</p>
		{@render problem('dueAt')}
	</div>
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
		{#each shownSlots as slot, index (index)}
			<FileUpload
				id="{id}-attachment-{index}"
				{sectionId}
				label={m.assignments_attachment_label({ number: kept.length + index + 1 })}
				maximumBytes={MAXIMUM_FILE_BYTES.lecturer}
				error={index === problemSlot ? messageOf('attachmentFileIds') : ''}
				bind:file={slot.file}
				bind:isUploading={slot.isUploading}
			/>
		{/each}
		<p role="status" class="sr-only">{announcement}</p>
	</fieldset>
	<div role="alert" class="empty:hidden">
		{#if failure}
			<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
		{/if}
	</div>
	<div class="flex flex-wrap justify-end gap-2">
		<Button
			variant="outline"
			href={saved
				? detailOf(saved.id)
				: resolve('/sections/[sectionId]/assignments', { sectionId })}
		>
			{m.action_cancel()}
		</Button>
		<Button type="submit" aria-disabled={isPending} class="aria-disabled:opacity-70">
			{isPending ? m.action_saving() : m.assignments_save()}
		</Button>
	</div>
	<p role="status" class="sr-only">{isPending ? m.action_saving() : ''}</p>
</form>
