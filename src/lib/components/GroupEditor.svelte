<script lang="ts">
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import GroupCopyDialog from '#lib/components/GroupCopyDialog.svelte';
	import type { Confirmation } from '#lib/components/LecturerAssignment.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { GroupMember, GroupRoster, GroupView } from '#lib/server/assignment-groups.ts';
	import type { GroupCopy } from '#lib/server/group-copies.ts';

	type Props = {
		sectionId: string;
		assignmentId: string;
		ask: (confirmation: Confirmation) => void;
		failureOf: (error: unknown) => string;
	};

	let { sectionId, assignmentId, ask, failureOf }: Readonly<Props> = $props();

	const id = $props.id();
	const UNTIL_CLOSED = { duration: Number.POSITIVE_INFINITY, id };
	const session = getSessionState();

	let roster = $state<GroupRoster | null>(null);
	let isAdding = $state(false);
	let hasFailed = $state(false);
	let newName = $state('');
	let nameProblem = $state('');
	let announcement = $state('');
	let copySummary = $state('');
	let isKeyboard = false;
	let isAskingToMove = false;
	let queue = Promise.resolve();
	const chosen: Partial<Record<string, string>> = {};

	const base = $derived(`/api/sections/${sectionId}/assignments/${assignmentId}`);
	const selectId = (studentId: string) => `${id}-student-${studentId}`;
	const groupOf = (groupId: string) => roster?.groups.find((group) => group.id === groupId);
	const groupIdOf = (studentId: string) =>
		roster?.groups.find((group) => group.members.some((member) => member.id === studentId))?.id ??
		'';

	function isNameTaken(groups: GroupView[], name: string): boolean {
		return groups.some((group) => group.name.toLowerCase() === name.toLowerCase());
	}

	function defaultName(groups: GroupView[]): string {
		let number = 1;
		while (isNameTaken(groups, m.groups_default_name({ number }))) number += 1;
		return m.groups_default_name({ number });
	}

	async function load() {
		hasFailed = false;
		try {
			const listed = await apiRequest<GroupRoster>(`${base}/groups`);
			const isSpent = !newName.trim() || isNameTaken(listed.groups, newName.trim());
			if (isSpent) newName = defaultName(listed.groups);
			roster = listed;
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
		try {
			const options = { method: 'POST', body: { name: newName } } as const;
			const { group } = await apiRequest<{ group: GroupView }>(`${base}/groups`, options);
			toast.success(m.groups_added({ name: group.name }));
			await load();
		} catch (error) {
			nameProblem = failureOf(error);
			document.getElementById(`${id}-new-name`)?.focus();
		} finally {
			isAdding = false;
		}
	}

	function resetSelect(studentId: string) {
		const select = document.getElementById(selectId(studentId));
		if (select instanceof HTMLSelectElement) select.value = groupIdOf(studentId);
	}

	async function save(student: GroupMember, to: string) {
		const path = `${base}/group-memberships/${student.id}`;
		try {
			if (to) await apiRequest(path, { method: 'PUT', body: { groupId: to } });
			else await apiRequest(path, { method: 'DELETE' });
			const wasFocused = document.activeElement?.id === selectId(student.id);
			await load();
			const group = groupOf(to)?.name ?? m.groups_ungrouped();
			announcement = m.groups_moved({ name: student.name, group });
			await tick();
			if (wasFocused) document.getElementById(selectId(student.id))?.focus();
		} catch (error) {
			const reason = failureOf(error);
			toast.error(m.groups_move_failed({ name: student.name, reason }), UNTIL_CLOSED);
			await load();
			await tick();
			resetSelect(student.id);
		} finally {
			if (chosen[student.id] === to) delete chosen[student.id];
		}
	}

	function place(student: GroupMember, to: string) {
		chosen[student.id] = to;
		queue = queue.then(() => save(student, to));
	}

	function askToMove(student: GroupMember, to: string) {
		isAskingToMove = true;
		ask({
			title: m.groups_move_question({ name: student.name }),
			warning: m.groups_move_warning(),
			action: m.groups_move_confirm(),
			returnTo: [selectId(student.id)],
			run: () => {
				isAskingToMove = false;
				place(student, to);
			},
			cancel: () => {
				isAskingToMove = false;
				resetSelect(student.id);
			}
		});
	}

	function commit(student: GroupMember, to: string) {
		const from = groupIdOf(student.id);
		if (isAskingToMove || to === (chosen[student.id] ?? from)) return;
		if (groupOf(from)?.hasSubmission || groupOf(to)?.hasSubmission) return askToMove(student, to);
		place(student, to);
	}

	function pressKey(event: KeyboardEvent, student: GroupMember) {
		isKeyboard = true;
		if (event.key !== 'Enter') return;
		event.preventDefault();
		commit(student, (event.currentTarget as HTMLSelectElement).value);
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
				toast.success(m.groups_deleted({ name }));
				await load();
			}
		});
	}

	function showCopied({ groups, skippedStudents }: GroupCopy) {
		copySummary = m.groups_copied({ count: groups.length, skipped: skippedStudents });
		void load();
	}

	void load();
</script>

{#snippet students(members: GroupMember[], groupId: string)}
	<ul class="border-t">
		{#each members as student (student.id)}
			<li class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b py-1.5">
				<label for={selectId(student.id)} class="min-w-0 flex-1 basis-40 wrap-anywhere">
					{student.name}
					<span class="text-muted-foreground tabular-nums">{student.studentNumber}</span>
				</label>
				<select
					id={selectId(student.id)}
					value={groupId}
					class="h-9 w-full min-w-0 rounded-md border border-input bg-popover px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring sm:w-52 md:text-sm"
					onpointerdown={() => (isKeyboard = false)}
					onkeydown={(event) => pressKey(event, student)}
					onchange={(event) => !isKeyboard && commit(student, event.currentTarget.value)}
					onblur={(event) => commit(student, event.currentTarget.value)}
				>
					<option value="">{m.groups_ungrouped()}</option>
					{#each roster?.groups ?? [] as option (option.id)}
						<option value={option.id}>{option.name}</option>
					{/each}
				</select>
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet groupSection(group: GroupView)}
	<div class="flex flex-col gap-1">
		<div class="flex flex-wrap items-center gap-1">
			<h4 class="min-w-0 flex-1 basis-32 font-medium wrap-anywhere">
				{m.groups_group_heading({ name: group.name, count: group.members.length })}
			</h4>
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
		</div>
		{#if group.hasSubmission}
			<p class="text-muted-foreground">{m.groups_has_submission()}</p>
		{/if}
		{@render students(group.members, group.id)}
	</div>
{/snippet}

<section aria-labelledby="{id}-heading" class="flex min-w-0 flex-col gap-4 border-t pt-4">
	<h3 id="{id}-heading" tabindex="-1" class="font-medium">{m.groups_heading()}</h3>
	{#if hasFailed}
		<div role="alert" class="flex flex-col items-start gap-3">
			<p>{m.groups_failed()}</p>
			<Button variant="outline" onclick={load}>{m.action_retry()}</Button>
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
		<p class="text-muted-foreground">{m.groups_keyboard_hint()}</p>
		<div class="flex flex-col gap-1">
			<h4 class="font-medium">
				{m.groups_ungrouped_heading({ count: roster.ungroupedStudents.length })}
			</h4>
			{@render students(roster.ungroupedStudents, '')}
		</div>
		{#each roster.groups as group (group.id)}
			{@render groupSection(group)}
		{/each}
	{/if}
	<p role="status" class="sr-only">{announcement}</p>
</section>
