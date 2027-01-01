<script lang="ts" module>
	export type Confirmation = {
		title: string;
		warning?: string;
		field?: { label: string; value: string };
		action: string;
		pending?: string;
		isDestructive?: boolean;
		returnTo: string[];
		run: (value: string) => void | Promise<void>;
		cancel?: () => void;
	};
</script>

<script lang="ts">
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import { toast } from 'svelte-sonner';
	import { resolve } from '$app/paths';
	import { apiRequest, ApiRequestError } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import AssignmentDeleteDialog from '#lib/components/AssignmentDeleteDialog.svelte';
	import AssignmentScoring from '#lib/components/AssignmentScoring.svelte';
	import GroupEditor from '#lib/components/GroupEditor.svelte';
	import SubmissionStatusList from '#lib/components/SubmissionStatusList.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentView } from '#lib/server/assignments.ts';

	type Props = {
		sectionId: string;
		assignment: AssignmentView;
		onchanged: (assignment: AssignmentView) => void;
	};

	let { sectionId, assignment, onchanged }: Readonly<Props> = $props();

	const id = $props.id();
	const UNTIL_CLOSED = { duration: Number.POSITIVE_INFINITY };
	const FAILURES: Record<string, () => string> = {
		'name.required': () => m.groups_name_required(),
		'name.too_long': () => m.groups_name_too_long(),
		'name.taken': () => m.groups_name_taken(),
		'sourceAssignmentId.unavailable': () => m.groups_copy_unavailable(),
		groups_exist: () => m.groups_copy_exists(),
		assignment_scored: () => m.groups_copy_scored(),
		group_not_found: () => m.groups_gone(),
		student_not_found: () => m.groups_student_gone(),
		in_use: () => m.groups_in_use(),
		group_scored: () => m.groups_scored(),
		assignment_not_grouped: () => m.groups_not_grouped(),
		assignment_not_found: () => m.assignments_missing(),
		section_not_found: () => m.section_missing_description(),
		network_error: () => m.failure_network(),
		unauthenticated: () => m.failure_session_ended()
	};

	let confirmation = $state.raw<Confirmation | null>(null);
	let isAsking = $state(false);
	let isAnswering = $state(false);
	let isPending = $state(false);
	let typed = $state('');
	let failure = $state('');
	let removal = $state.raw<object | null>(null);
	let statusList = $state<{ read: () => Promise<() => void> }>();
	let groupEditor = $state<{ reload: () => Promise<void> } | null>();

	const isClosed = $derived(assignment.closedAt !== null);

	function failureOf(error: unknown): string {
		const field = error instanceof ApiRequestError ? error.fields[0] : undefined;
		const key = field ? `${field.field}.${field.code}` : failureCode(error);
		return (FAILURES[key] ?? m.failure_unexpected)();
	}

	function readList(): Promise<() => void> {
		return statusList?.read() ?? Promise.resolve(() => {});
	}

	async function reloadLists() {
		if (groupEditor) return groupEditor.reload();
		(await readList())();
	}

	async function setClosed(shouldClose: boolean) {
		isPending = true;
		try {
			const path = `/api/sections/${sectionId}/assignments/${assignment.id}`;
			const answer = await apiRequest<{ assignment: AssignmentView }>(path, {
				method: 'PATCH',
				body: { isClosed: shouldClose }
			});
			onchanged(answer.assignment);
			const done = shouldClose ? m.assignments_closed_done : m.assignments_reopened;
			toast.success(done({ title: answer.assignment.title }));
		} finally {
			isPending = false;
		}
	}

	function ask(next: Confirmation) {
		confirmation = next;
		typed = next.field?.value ?? '';
		failure = '';
		isAsking = true;
	}

	async function toggle() {
		if (isPending) return;
		if (!isClosed) {
			return ask({
				title: m.assignments_close_question({ title: assignment.title }),
				warning: m.assignments_close_warning(),
				action: m.assignments_close(),
				pending: m.assignments_closing(),
				returnTo: [`${id}-state`],
				run: () => setClosed(true)
			});
		}
		try {
			await setClosed(false);
		} catch (error) {
			toast.error(failureOf(error), { ...UNTIL_CLOSED, id });
		}
	}

	function changeAsking(shouldOpen: boolean) {
		if (shouldOpen || isAnswering) return;
		isAsking = false;
		confirmation?.cancel?.();
	}

	async function confirm(event: SubmitEvent) {
		event.preventDefault();
		if (!confirmation || isAnswering) return;
		isAnswering = true;
		failure = '';
		try {
			await confirmation.run(typed);
			isAsking = false;
		} catch (error) {
			failure = failureOf(error);
		} finally {
			isAnswering = false;
		}
	}

	function restoreFocus(event: Event) {
		event.preventDefault();
		const found = confirmation?.returnTo.map((target) => document.getElementById(target));
		found?.find((element) => element !== null)?.focus();
	}
</script>

<AssignmentScoring {sectionId} {assignment} />

<div class="flex flex-wrap gap-2 border-t pt-4">
	<Button
		variant="outline"
		href={resolve('/sections/[sectionId]/assignments/[assignmentId]/edit', {
			sectionId,
			assignmentId: assignment.id
		})}
	>
		<PencilIcon aria-hidden="true" />
		{m.assignments_edit()}
	</Button>
	<Button
		id="{id}-state"
		variant="outline"
		aria-disabled={isPending}
		class="aria-disabled:opacity-70"
		onclick={toggle}
	>
		{isClosed ? m.assignments_reopen() : m.assignments_close()}
	</Button>
	<Button id="{id}-delete" variant="destructive" onclick={() => (removal = {})}>
		<TrashIcon aria-hidden="true" />
		{m.assignments_delete()}
	</Button>
</div>

<SubmissionStatusList
	bind:this={statusList}
	{sectionId}
	assignmentId={assignment.id}
	kind={assignment.kind}
	onreload={reloadLists}
/>

{#if assignment.kind === 'group'}
	<GroupEditor
		bind:this={groupEditor}
		{sectionId}
		assignmentId={assignment.id}
		{ask}
		{failureOf}
		{readList}
	/>
{/if}

<Dialog.Root bind:open={() => isAsking, changeAsking}>
	<Dialog.Content aria-describedby={undefined} onCloseAutoFocus={restoreFocus}>
		{#if confirmation}
			{const { title, warning, field, action, pending, isDestructive } = $derived(confirmation)}
			<Dialog.Title class="pr-8 text-lg leading-snug wrap-anywhere">{title}</Dialog.Title>
			<form class="flex min-w-0 flex-col gap-4" novalidate onsubmit={confirm}>
				{#if warning}<p>{warning}</p>{/if}
				{#if field}
					<div class="flex flex-col gap-2">
						<Label for="{id}-field">{field.label}</Label>
						<Input id="{id}-field" bind:value={typed} autocomplete="off" />
					</div>
				{/if}
				<div role="alert" class="empty:hidden">
					{#if failure}
						<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
					{/if}
				</div>
				<div class="flex flex-wrap justify-end gap-2">
					<Button variant="outline" onclick={() => changeAsking(false)}>{m.action_cancel()}</Button>
					<Button
						type="submit"
						variant={isDestructive ? 'destructive' : 'default'}
						aria-disabled={isAnswering}
						class="aria-disabled:opacity-70"
					>
						{isAnswering ? (pending ?? action) : action}
					</Button>
				</div>
			</form>
			<p role="status" class="sr-only">{isAnswering ? (pending ?? '') : ''}</p>
		{/if}
	</Dialog.Content>
</Dialog.Root>

{#key removal}
	{#if removal}
		<AssignmentDeleteDialog {sectionId} {assignment} returnId="{id}-delete" />
	{/if}
{/key}
