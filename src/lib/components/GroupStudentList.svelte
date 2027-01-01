<script lang="ts">
	import type { Snippet } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { apiRequest } from '#lib/api-client.ts';
	import type { Confirmation } from '#lib/components/LecturerAssignment.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { formatHundredths } from '#lib/scoring/score-text.ts';
	import type { GroupMember, GroupRoster, GroupView } from '#lib/server/assignment-groups.ts';

	type Props = {
		base: string;
		roster: GroupRoster;
		ask: (confirmation: Confirmation) => void;
		failureOf: (error: unknown) => string;
		reload: (hold: () => () => void) => Promise<void>;
		actions: Snippet<[GroupView]>;
		headingId: (groupId: string) => string;
	};

	let { base, roster, ask, failureOf, reload, actions, headingId }: Readonly<Props> = $props();

	const id = $props.id();
	const UNTIL_CLOSED = { duration: Number.POSITIVE_INFINITY, id };
	const STEP_KEYS = new Set([
		'ArrowUp',
		'ArrowDown',
		'ArrowLeft',
		'ArrowRight',
		'Home',
		'End',
		'PageUp',
		'PageDown'
	]);

	let lists = $state<HTMLElement>();
	let announcement = $state('');
	let drafts = $state<Partial<Record<string, string>>>({});
	let sent = $state<Partial<Record<string, string>>>({});
	let isStepping = false;
	let isAskingToMove = false;
	let isRedrawing = false;
	let queue = Promise.resolve();

	const selectId = (studentId: string) => `${id}-student-${studentId}`;
	const unsavedId = (studentId: string) => `${selectId(studentId)}-unsaved`;
	const groupOf = (groupId: string) => roster.groups.find((group) => group.id === groupId);
	const groupIdOf = (studentId: string) =>
		roster.groups.find((group) => group.members.some((member) => member.id === studentId))?.id ??
		'';
	const topOf = (element: Element) => element.getBoundingClientRect().top;
	const scoreText = (value: number) => formatHundredths(value, getLocale());

	function isUnsent(studentId: string): boolean {
		const draft = drafts[studentId];
		return draft !== undefined && draft !== (sent[studentId] ?? groupIdOf(studentId));
	}

	function isOnScreen(element: Element): boolean {
		const { top, bottom } = element.getBoundingClientRect();
		return bottom > 0 && top < window.innerHeight;
	}

	function heldElsewhere(select: Element): Element | null {
		const focused = document.activeElement;
		if (!focused || focused === select || !lists?.contains(focused)) return null;
		return isOnScreen(focused) ? focused : null;
	}

	function anchorOf(row: Element, select: Element, heading: Element) {
		const held = heldElsewhere(select);
		if (held) return { element: held, top: topOf(held) };
		const next = row.nextElementSibling;
		if (next) return { element: next, top: topOf(row) };
		const element = row.previousElementSibling ?? heading;
		return { element, top: topOf(element) };
	}

	function holdPlace(studentId: string): () => void {
		isRedrawing = true;
		const select = document.getElementById(selectId(studentId));
		const row = select?.closest('li');
		const heading = row?.closest('[data-list]')?.querySelector('h4');
		if (!select || !row || !heading) return () => void (isRedrawing = false);
		const beside = row.nextElementSibling ?? row.previousElementSibling;
		const successor = beside?.querySelector('select') ?? heading;
		const anchor = anchorOf(row, select, heading);
		const hasHadFocus = document.activeElement === select;
		const isChoosing = hasHadFocus && isUnsent(studentId);
		return () => {
			isRedrawing = false;
			if (select.isConnected) return;
			if (isChoosing) return document.getElementById(selectId(studentId))?.focus();
			window.scrollBy({ top: topOf(anchor.element) - anchor.top, behavior: 'instant' });
			if (hasHadFocus) successor.focus({ preventScroll: true });
		};
	}

	async function save(student: GroupMember, to: string) {
		const path = `${base}/group-memberships/${student.id}`;
		try {
			if (to) await apiRequest(path, { method: 'PUT', body: { groupId: to } });
			else await apiRequest(path, { method: 'DELETE' });
			await reload(() => holdPlace(student.id));
			const group = groupOf(to)?.name ?? m.groups_ungrouped();
			announcement = m.groups_moved({ name: student.name, group });
		} catch (error) {
			const reason = failureOf(error);
			toast.error(m.groups_move_failed({ name: student.name, reason }), UNTIL_CLOSED);
			await reload(() => holdPlace(student.id));
		} finally {
			if (sent[student.id] === to) delete sent[student.id];
			if (drafts[student.id] === to) delete drafts[student.id];
		}
	}

	function place(student: GroupMember, to: string) {
		sent[student.id] = to;
		drafts[student.id] = to;
		queue = queue.then(() => save(student, to));
	}

	function moveTitle(name: string, from: string, to: string): string {
		const target = groupOf(to);
		if (target) return m.groups_move_question({ name, group: target.name });
		return m.groups_remove_question({ name, group: groupOf(from)?.name ?? '' });
	}

	function scoreWarning(studentId: string, from: string, to: string): string {
		const before = groupOf(from)?.score ?? null;
		const after = groupOf(to)?.score ?? null;
		const own = roster.ownScores[studentId];
		if (own !== undefined && to && after === null)
			return m.groups_move_score_overrides({ score: scoreText(own) });
		if (before === null && after === null) return '';
		if (own !== undefined) return m.groups_move_score_stays({ score: scoreText(own) });
		if (before === after) return '';
		if (after === null) return m.groups_move_score_empties();
		if (before === null) return m.groups_move_score_gets({ score: scoreText(after) });
		return m.groups_move_score_changes({ before: scoreText(before), after: scoreText(after) });
	}

	function moveWarning({ id: studentId, name }: GroupMember, from: string, to: string): string {
		const source = groupOf(from);
		const target = groupOf(to);
		const kept = source?.hasSubmission && m.groups_move_keeps({ name, group: source.name });
		const joined = target?.hasSubmission && m.groups_move_joins({ name, group: target.name });
		return [kept, joined, scoreWarning(studentId, from, to)].filter(Boolean).join(' ');
	}

	function askToMove(student: GroupMember, from: string, to: string) {
		isAskingToMove = true;
		ask({
			title: moveTitle(student.name, from, to),
			warning: moveWarning(student, from, to),
			action: to ? m.groups_move_confirm() : m.groups_remove_confirm(),
			returnTo: [selectId(student.id)],
			run: () => {
				isAskingToMove = false;
				place(student, to);
			},
			cancel: () => {
				isAskingToMove = false;
				drafts[student.id] = sent[student.id];
			}
		});
	}

	function commit(student: GroupMember, to: string) {
		const from = groupIdOf(student.id);
		if (isRedrawing || isAskingToMove || to === (sent[student.id] ?? from)) return;
		if (moveWarning(student, from, to)) return askToMove(student, from, to);
		place(student, to);
	}

	function leave(student: GroupMember) {
		const draft = drafts[student.id];
		if (draft !== undefined) commit(student, draft);
	}

	function choose(student: GroupMember, to: string) {
		drafts[student.id] = to;
		if (!isStepping) commit(student, to);
	}

	function isStepKey({ key, altKey, ctrlKey, metaKey }: KeyboardEvent): boolean {
		if (altKey || ctrlKey || metaKey) return false;
		return STEP_KEYS.has(key) || (key.length === 1 && key !== ' ');
	}

	function pressKey(event: KeyboardEvent, student: GroupMember) {
		isStepping = isStepKey(event);
		if (event.key !== 'Enter') return;
		event.preventDefault();
		commit(student, (event.currentTarget as HTMLSelectElement).value);
	}
</script>

{#snippet row(student: GroupMember, groupId: string)}
	<li class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b py-1.5">
		<label for={selectId(student.id)} class="min-w-0 flex-1 basis-40 wrap-anywhere">
			{student.name}
			<span class="text-muted-foreground tabular-nums">{student.studentNumber}</span>
		</label>
		<select
			id={selectId(student.id)}
			value={drafts[student.id] ?? groupId}
			aria-describedby={isUnsent(student.id) ? unsavedId(student.id) : undefined}
			class="h-9 w-full min-w-0 rounded-md border border-input bg-popover px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring sm:w-52 md:text-sm"
			onpointerdown={() => (isStepping = false)}
			onkeydown={(event) => pressKey(event, student)}
			onkeyup={() => (isStepping = false)}
			onchange={(event) => choose(student, event.currentTarget.value)}
			onblur={() => leave(student)}
		>
			<option value="">{m.groups_ungrouped()}</option>
			{#each roster.groups as option (option.id)}
				<option value={option.id}>{option.name}</option>
			{/each}
		</select>
		{#if isUnsent(student.id)}
			<p id={unsavedId(student.id)} class="w-full text-sm text-destructive sm:text-right">
				{m.groups_unsaved()}
			</p>
		{/if}
	</li>
{/snippet}

{#snippet students(members: GroupMember[], groupId: string)}
	<ul aria-labelledby={headingId(groupId)} class="border-t">
		{#each members as student (student.id)}
			{@render row(student, groupId)}
		{/each}
	</ul>
{/snippet}

<div bind:this={lists} class="flex flex-col gap-4">
	<p class="text-muted-foreground pointer-coarse:hidden">{m.groups_keyboard_hint()}</p>
	<div data-list class="flex flex-col gap-1">
		<h4 id={headingId('')} tabindex="-1" class="font-medium">
			{m.groups_ungrouped_heading({ count: roster.ungroupedStudents.length })}
		</h4>
		{@render students(roster.ungroupedStudents, '')}
	</div>
	{#each roster.groups as group (group.id)}
		<div data-list class="flex flex-col gap-1">
			<div class="flex flex-wrap items-center gap-1">
				<h4
					id={headingId(group.id)}
					tabindex="-1"
					class="min-w-0 flex-1 basis-32 font-medium wrap-anywhere"
				>
					{m.groups_group_heading({ name: group.name, count: group.members.length })}
				</h4>
				{@render actions(group)}
			</div>
			{#if group.hasScore}
				<p class="text-muted-foreground">{m.groups_has_score()}</p>
			{:else if group.hasSubmission}
				<p class="text-muted-foreground">{m.groups_has_submission()}</p>
			{/if}
			{@render students(group.members, group.id)}
		</div>
	{/each}
</div>
<p role="status" class="sr-only">{announcement}</p>
