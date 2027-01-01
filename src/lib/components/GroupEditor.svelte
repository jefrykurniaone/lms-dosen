<script lang="ts">
	import { flushSync, tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import GroupCopyDialog from '#lib/components/GroupCopyDialog.svelte';
	import GroupStudentList from '#lib/components/GroupStudentList.svelte';
	import type { Confirmation } from '#lib/components/LecturerAssignment.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { GroupRoster, GroupView } from '#lib/server/assignment-groups.ts';
	import type { GroupCopy } from '#lib/server/group-copies.ts';

	type Props = {
		sectionId: string;
		assignmentId: string;
		ask: (confirmation: Confirmation) => void;
		failureOf: (error: unknown) => string;
		readList: () => Promise<() => void>;
	};
	type Update = {
		hold?: () => () => void;
		isFromGroups?: boolean;
		readOther?: () => Promise<() => void>;
	};

	let { sectionId, assignmentId, ask, failureOf, readList }: Readonly<Props> = $props();

	const id = $props.id();
	const session = getSessionState();

	let roster = $state<GroupRoster | null>(null);
	let isAdding = $state(false);
	let hasFailed = $state(false);
	let newName = $state('');
	let nameProblem = $state('');
	let outcome = $state('');
	let copySummary = $state('');
	let section = $state<HTMLElement>();
	let content = $state<HTMLElement>();
	let updates = Promise.resolve();

	const base = $derived(`/api/sections/${sectionId}/assignments/${assignmentId}`);

	function isNameTaken(groups: GroupView[], name: string): boolean {
		return groups.some((group) => group.name.toLowerCase() === name.toLowerCase());
	}

	function defaultName(groups: GroupView[]): string {
		let number = 1;
		while (isNameTaken(groups, m.groups_default_name({ number }))) number += 1;
		return m.groups_default_name({ number });
	}

	async function fetchRoster(): Promise<GroupRoster | null> {
		try {
			return await apiRequest<GroupRoster>(`${base}/groups`);
		} catch (error) {
			if (failureCode(error) === 'unauthenticated') session.user = null;
			return null;
		}
	}

	function holdContent(isFromGroups: boolean): () => void {
		const isAtGroups = isFromGroups || section?.contains(document.activeElement);
		const held = content;
		if (!isAtGroups || !held) return () => {};
		const top = held.getBoundingClientRect().top;
		return () => {
			window.scrollBy({ top: held.getBoundingClientRect().top - top, behavior: 'instant' });
		};
	}

	async function redraw(listed: GroupRoster, hold?: () => () => void) {
		const isSpent = !newName.trim() || isNameTaken(listed.groups, newName.trim());
		if (isSpent) newName = defaultName(listed.groups);
		const settle = hold?.();
		roster = listed;
		await tick();
		settle?.();
	}

	async function update({ hold, isFromGroups = true, readOther = readList }: Update) {
		if (!roster) hasFailed = false;
		const [listed, showOther] = await Promise.all([fetchRoster(), readOther()]);
		const keepPlace = holdContent(isFromGroups);
		flushSync(() => {
			showOther();
			hasFailed = !listed;
		});
		keepPlace();
		if (listed) await redraw(listed, hold);
	}

	function queue(change: Update): Promise<void> {
		updates = updates.then(() => update(change));
		return updates;
	}

	function load(hold?: () => () => void): Promise<void> {
		return queue({ hold });
	}

	export function reload(): Promise<void> {
		return queue({ isFromGroups: false });
	}

	async function add(event: SubmitEvent) {
		event.preventDefault();
		if (isAdding) return;
		isAdding = true;
		nameProblem = '';
		outcome = '';
		try {
			const options = { method: 'POST', body: { name: newName } } as const;
			const { group } = await apiRequest<{ group: GroupView }>(`${base}/groups`, options);
			await load();
			outcome = m.groups_added({ name: group.name });
		} catch (error) {
			nameProblem = failureOf(error);
			document.getElementById(`${id}-new-name`)?.focus();
		} finally {
			isAdding = false;
		}
	}

	function report(sentence: string) {
		if (outcome) outcome = sentence;
		toast.success(sentence);
	}

	const listHeadingId = (groupId: string) => `${id}-list-${groupId}`;

	function headingsAfterDelete(groupId: string): string[] {
		const groups = roster?.groups ?? [];
		const index = groups.findIndex((group) => group.id === groupId);
		const beside = [groups[index + 1], groups[index - 1]].flatMap((group) => group?.id ?? []);
		return [...beside, ''].map(listHeadingId);
	}

	function askToRename({ id: groupId, name }: GroupView) {
		ask({
			title: m.groups_rename_question({ name }),
			field: { label: m.groups_name_label(), value: name },
			action: m.action_save(),
			returnTo: [`${id}-rename-${groupId}`, `${id}-heading`],
			cancel: load,
			run: async (typed: string) => {
				const options = { method: 'PATCH', body: { name: typed } } as const;
				await apiRequest(`${base}/groups/${groupId}`, options);
				report(m.groups_renamed({ name: typed.trim() }));
				await load();
			}
		});
	}

	function askToDelete({ id: groupId, name }: GroupView) {
		ask({
			title: m.groups_delete_question({ name }),
			warning: m.groups_delete_warning(),
			action: m.action_delete(),
			isDestructive: true,
			returnTo: [`${id}-delete-${groupId}`, ...headingsAfterDelete(groupId)],
			cancel: load,
			run: async () => {
				await apiRequest(`${base}/groups/${groupId}`, { method: 'DELETE' });
				report(m.groups_deleted({ name }));
				await load();
			}
		});
	}

	function showCopied({ groups, skippedStudents }: GroupCopy) {
		const copied = m.groups_copied({ count: groups.length });
		const skipped = m.groups_copied_skipped({ skipped: skippedStudents });
		copySummary = skippedStudents > 0 ? `${copied} ${skipped}` : copied;
		void load();
	}

	void queue({ readOther: () => Promise.resolve(() => {}) });
</script>

{#snippet actions(group: GroupView)}
	<Button
		id="{id}-rename-{group.id}"
		variant="ghost"
		aria-label={m.groups_rename_item({ name: group.name })}
		onclick={() => askToRename(group)}
	>
		{m.groups_rename()}
	</Button>
	{#if !group.hasSubmission && !group.hasScore}
		<Button
			id="{id}-delete-{group.id}"
			variant="ghost"
			aria-label={m.action_delete_item({ name: group.name })}
			onclick={() => askToDelete(group)}
		>
			{m.action_delete()}
		</Button>
	{/if}
{/snippet}

<section
	bind:this={section}
	aria-labelledby="{id}-heading"
	class="flex max-w-2xl min-w-0 flex-col gap-4 border-t pt-4"
>
	<h3 id="{id}-heading" tabindex="-1" class="font-medium">{m.groups_heading()}</h3>
	{#if hasFailed}
		<div role="alert" class="flex flex-col items-start gap-3">
			<p>{m.groups_failed()}</p>
			<Button variant="outline" onclick={() => load()}>{m.action_retry()}</Button>
		</div>
	{/if}
	{#if roster}
		<div bind:this={content} class="flex min-w-0 flex-col gap-4">
			<form class="flex flex-col gap-2" novalidate onsubmit={add}>
				<Label for="{id}-new-name">{m.groups_new_name_label()}</Label>
				<div class="flex flex-wrap gap-2">
					<Input
						id="{id}-new-name"
						bind:value={newName}
						autocomplete="off"
						class="min-w-0 flex-1 basis-40 sm:max-w-64"
						aria-invalid={nameProblem ? true : undefined}
						aria-describedby={nameProblem ? `${id}-new-name-problem` : undefined}
					/>
					<Button type="submit" variant="outline">{m.groups_add()}</Button>
				</div>
				<p id="{id}-new-name-problem" role="alert" class="text-destructive empty:hidden">
					{nameProblem}
				</p>
				<p role="status" class="empty:-mt-2">{outcome}</p>
			</form>
			<GroupCopyDialog
				{sectionId}
				{assignmentId}
				isAvailable={roster.groups.length === 0}
				returnId="{id}-heading"
				{failureOf}
				oncopied={showCopied}
			/>
			<p role="status" class="empty:hidden">{copySummary}</p>
			<GroupStudentList
				{base}
				{roster}
				{ask}
				{failureOf}
				reload={load}
				{actions}
				headingId={listHeadingId}
			/>
		</div>
	{:else if !hasFailed}
		<p role="status" class="text-muted-foreground">{m.session_loading()}</p>
	{/if}
</section>
