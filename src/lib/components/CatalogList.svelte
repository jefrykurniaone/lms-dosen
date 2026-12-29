<script lang="ts">
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import { getContext, tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';

	type Values = Record<string, string>;
	type Field = {
		name: string;
		label: string;
		hint?: string;
		inputmode?: 'numeric';
		options?: { value: string; label: string }[];
		isFixed?: boolean;
		problemOf?: (value: string) => string;
	};
	type User = { id: string; label: string };
	type Item = { id: string; label: string; note?: string; values: Values };
	type Props = {
		heading: string;
		addLabel: string;
		emptyText: string;
		twinText: string;
		items: Item[];
		fields: Field[];
		save: (values: Values, itemId?: string) => Promise<string>;
		remove: (itemId: string) => Promise<void>;
		usersOf: (itemId: string) => Promise<User[]>;
	};

	let {
		heading,
		addLabel,
		emptyText,
		twinText,
		items,
		fields,
		save,
		remove,
		usersOf
	}: Readonly<Props> = $props();

	const id = $props.id();
	const sidebar = getContext<{ reload: () => Promise<void> } | undefined>('section-list');
	const MAXIMUM_NAME_LENGTH = 100;
	const FAILURES: Record<string, () => string> = {
		already_exists: () => twinText,
		network_error: () => m.failure_network(),
		unauthenticated: () => m.failure_session_ended()
	};

	let isEditorOpen = $state(false);
	let isRemovalOpen = $state(false);
	let isPending = $state(false);
	let hasSubmitted = $state(false);
	let failure = $state('');
	let edited = $state<Item | null>(null);
	let doomed = $state<Item | null>(null);
	let values = $state<Values>({});
	let users = $state<User[] | null>(null);
	let isRemoved = false;

	const visibleFields = $derived(fields.filter((field) => !(edited && field.isFixed)));
	const removalTitle = $derived.by(() => {
		const name = doomed ? nameOf(doomed) : '';
		return users ? m.in_use_heading({ name }) : m.delete_question({ name });
	});
	const editorTitle = $derived(edited ? m.action_edit_item({ name: nameOf(edited) }) : addLabel);

	function nameOf({ label, note }: Item): string {
		return note ? m.name_with_note({ name: label, note }) : label;
	}

	function problemOf(field: Field): string {
		return hasSubmitted ? (field.problemOf?.(values[field.name] ?? '') ?? '') : '';
	}

	function describedBy(field: Field): string | undefined {
		const ids = [
			problemOf(field) && `${id}-${field.name}-error`,
			field.hint && `${id}-${field.name}-hint`
		];
		return ids.filter(Boolean).join(' ') || undefined;
	}

	function explain(code: string): string {
		return (FAILURES[code] ?? m.failure_unexpected)();
	}

	function openEditor(item: Item | null) {
		edited = item;
		const initial = fields.map((field) => [field.name, field.options?.[0]?.value ?? '']);
		values = { ...(Object.fromEntries(initial) as Values), ...item?.values };
		hasSubmitted = false;
		failure = '';
		isEditorOpen = true;
	}

	function openRemoval(item: Item) {
		doomed = item;
		users = null;
		failure = '';
		isRemoved = false;
		isRemovalOpen = true;
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		hasSubmitted = true;
		failure = '';
		const invalid = visibleFields.find((field) => problemOf(field));
		if (invalid) return document.getElementById(`${id}-${invalid.name}`)?.focus();

		isPending = true;
		try {
			const name = await save(values, edited?.id);
			await sidebar?.reload();
			isEditorOpen = false;
			toast.success(m.saved({ name }));
		} catch (error) {
			failure = explain(failureCode(error));
		} finally {
			isPending = false;
		}
	}

	async function showUsers(item: Item) {
		users = await usersOf(item.id).catch((lookupError: unknown) => {
			failureCode(lookupError);
			failure = m.in_use_list_failed();
			return [];
		});
		await tick();
		document.getElementById(`${id}-close`)?.focus();
	}

	async function confirmRemoval() {
		const item = doomed;
		if (isPending || !item) return;
		isPending = true;
		failure = '';
		try {
			await remove(item.id);
			isRemoved = true;
			isRemovalOpen = false;
			toast.success(m.deleted({ name: nameOf(item) }));
		} catch (error) {
			const code = failureCode(error);
			if (code === 'in_use') await showUsers(item);
			else failure = explain(code);
		} finally {
			isPending = false;
		}
	}

	function restoreFocus(event: Event) {
		if (!isRemoved) return;
		event.preventDefault();
		document.getElementById(`${id}-add`)?.focus();
	}
</script>

{#snippet failureBox()}
	<div role="alert" class="empty:hidden">
		{#if failure}
			<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
		{/if}
	</div>
{/snippet}

{#snippet control(field: Field)}
	{const shared = $derived({
		id: `${id}-${field.name}`,
		'aria-invalid': problemOf(field) ? (true as const) : undefined,
		'aria-describedby': describedBy(field)
	})}
	<div class="flex flex-col gap-2">
		<Label for="{id}-{field.name}">{field.label}</Label>
		{#if field.options}
			<select
				{...shared}
				bind:value={values[field.name]}
				class="h-9 w-full min-w-0 rounded-md border border-input bg-popover px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
			>
				{#each field.options as option (option.value)}
					<option value={option.value}>{option.label}</option>
				{/each}
			</select>
		{:else}
			<Input
				{...shared}
				bind:value={values[field.name]}
				inputmode={field.inputmode}
				maxlength={MAXIMUM_NAME_LENGTH}
				autocomplete="off"
			/>
		{/if}
		{#if problemOf(field)}
			<p id="{id}-{field.name}-error" class="text-sm text-destructive">{problemOf(field)}</p>
		{/if}
		{#if field.hint}
			<p id="{id}-{field.name}-hint" class="text-sm text-muted-foreground">{field.hint}</p>
		{/if}
	</div>
{/snippet}

<section aria-labelledby="{id}-heading" class="flex flex-col">
	<div class="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
		<h2 id="{id}-heading" class="font-semibold">{heading}</h2>
		<Button id="{id}-add" variant="outline" onclick={() => openEditor(null)}>
			<PlusIcon aria-hidden="true" />
			{addLabel}
		</Button>
	</div>
	<ul class="border-t">
		{#each items as item (item.id)}
			<li class="flex min-h-11 items-center gap-1 border-b py-1 pr-2 pl-4">
				<span class="min-w-0 flex-1 wrap-anywhere">
					{item.label}
					{#if item.note}<span class="ml-2 text-sm text-muted-foreground">{item.note}</span>{/if}
				</span>
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label={m.action_edit_item({ name: nameOf(item) })}
					onclick={() => openEditor(item)}
				>
					<PencilIcon />
				</Button>
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label={m.action_delete_item({ name: nameOf(item) })}
					onclick={() => openRemoval(item)}
				>
					<TrashIcon />
				</Button>
			</li>
		{:else}
			<li class="px-4 py-4 text-muted-foreground">{emptyText}</li>
		{/each}
	</ul>
</section>

<Dialog.Root bind:open={isEditorOpen}>
	<Dialog.Content aria-describedby={undefined}>
		<Dialog.Header>
			<Dialog.Title class="pr-8 text-lg wrap-anywhere">{editorTitle}</Dialog.Title>
		</Dialog.Header>
		{@render failureBox()}
		<form novalidate onsubmit={submit} class="flex flex-col gap-4">
			{#each visibleFields as field (field.name)}
				{@render control(field)}
			{/each}
			<Button type="submit" aria-disabled={isPending} class="self-end aria-disabled:opacity-70">
				{isPending ? m.action_saving() : m.action_save()}
			</Button>
		</form>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={isRemovalOpen}>
	<Dialog.Content aria-describedby={undefined} onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg wrap-anywhere">{removalTitle}</Dialog.Title>
		{#if users}
			<div role="alert">
				<p>{users.length > 0 ? m.in_use_by() : m.in_use_elsewhere()}</p>
				<ul class="mt-2 list-disc pl-5">
					{#each users as user (user.id)}
						<li class="wrap-anywhere">{user.label}</li>
					{/each}
				</ul>
			</div>
			{@render failureBox()}
			<Button id="{id}-close" class="self-end" onclick={() => (isRemovalOpen = false)}>
				{m.ui_close()}
			</Button>
		{:else}
			{@render failureBox()}
			<p>{m.delete_warning()}</p>
			<div class="flex flex-wrap justify-end gap-2">
				<Button variant="outline" onclick={() => (isRemovalOpen = false)}>
					{m.action_cancel()}
				</Button>
				<Button variant="destructive" aria-disabled={isPending} onclick={confirmRemoval}>
					{isPending ? m.action_deleting() : m.action_delete()}
				</Button>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
