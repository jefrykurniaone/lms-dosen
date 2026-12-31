<script lang="ts">
	import { tick } from 'svelte';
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
	};

	let { sectionId, assignmentId, ask, failureOf }: Readonly<Props> = $props();

	const id = $props.id();
	const session = getSessionState();

	let roster = $state<GroupRoster | null>(null);
	let isAdding = $state(false);
	let hasFailed = $state(false);
	let newName = $state('');
	let nameProblem = $state('');
	let added = $state('');
	let copySummary = $state('');

	const base = $derived(`/api/sections/${sectionId}/assignments/${assignmentId}`);

	function isNameTaken(groups: GroupView[], name: string): boolean {
		return groups.some((group) => group.name.toLowerCase() === name.toLowerCase());
	}

	function defaultName(groups: GroupView[]): string {
		let number = 1;
		while (isNameTaken(groups, m.groups_default_name({ number }))) number += 1;
		return m.groups_default_name({ number });
	}

	async function load(hold?: () => () => void) {
		hasFailed = false;
		try {
			const listed = await apiRequest<GroupRoster>(`${base}/groups`);
			const isSpent = !newName.trim() || isNameTaken(listed.groups, newName.trim());
			if (isSpent) newName = defaultName(listed.groups);
			const settle = hold?.();
			roster = listed;
			await tick();
			settle?.();
		} catch (error) {
			if (failureCode(error) === 'unauthenticated') session.user = null;
			hasFailed = true;
		}
	}

	async function add(event: SubmitEvent) {
		event.preventDefault();
		if (isAdding) return;
		isAdding = true;
		nameProblem = '';
		added = '';
		try {
			const options = { method: 'POST', body: { name: newName } } as const;
			const { group } = await apiRequest<{ group: GroupView }>(`${base}/groups`, options);
			await load();
			added = m.groups_added({ name: group.name });
		} catch (error) {
			nameProblem = failureOf(error);
			document.getElementById(`${id}-new-name`)?.focus();
		} finally {
			isAdding = false;
		}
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
				added = '';
				toast.success(m.groups_renamed({ name: typed.trim() }));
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
			returnTo: [`${id}-delete-${groupId}`, `${id}-heading`],
			cancel: load,
			run: async () => {
				await apiRequest(`${base}/groups/${groupId}`, { method: 'DELETE' });
				added = '';
				toast.success(m.groups_deleted({ name }));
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

	void load();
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
	{#if !group.hasSubmission}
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

<section aria-labelledby="{id}-heading" class="flex max-w-2xl min-w-0 flex-col gap-4 border-t pt-4">
	<h3 id="{id}-heading" tabindex="-1" class="font-medium">{m.groups_heading()}</h3>
	{#if hasFailed}
		<div role="alert" class="flex flex-col items-start gap-3">
			<p>{m.groups_failed()}</p>
			<Button variant="outline" onclick={() => load()}>{m.action_retry()}</Button>
		</div>
	{:else if !roster}
		<p role="status" class="text-muted-foreground">{m.session_loading()}</p>
	{:else}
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
			<p role="status" class="empty:-mt-2">{added}</p>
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
		<GroupStudentList {base} {roster} {ask} {failureOf} reload={load} {actions} />
	{/if}
</section>
