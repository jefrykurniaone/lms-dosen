<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentView } from '#lib/server/assignments.ts';
	import type { Scheme } from '#lib/server/grading-schemes.ts';
	import type { StatusList } from '#lib/server/submission-status.ts';

	type Props = {
		sectionId: string;
		assignment: Pick<AssignmentView, 'id' | 'title' | 'kind'>;
		change: 'replace' | 'unlink';
		linkedName: string;
		scheme: Scheme;
		focusIds: { trigger: string; linked: string; add: string };
		onchanged: () => Promise<void>;
	};

	let props: Readonly<Props> = $props();

	const id = $props.id();
	const SELECT =
		'h-9 w-full min-w-0 rounded-md border border-input bg-popover px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring md:text-sm';
	const FAILURES: Record<string, () => string> = {
		assessment_linked: () => m.assessments_link_taken(),
		assessment_not_found: () => m.assessments_gone(),
		assignment_not_found: () => m.assignments_missing(),
		section_not_found: () => m.section_missing_description(),
		network_error: () => m.failure_network(),
		unauthenticated: () => m.failure_session_ended()
	};

	let isOpen = $state(true);
	let isPending = $state(false);
	let isDone = false;
	let isScored = $state<boolean | null>(null);
	let isUnchecked = $state(false);
	let choice = $state('');
	let failure = $state('');

	const isUnlink = $derived(props.change === 'unlink');
	const offered = $derived(
		props.scheme.components
			.flatMap(({ assessments }) => assessments)
			.filter(({ assignmentId }) => assignmentId === null)
	);
	const selected = $derived(offered.find((other) => other.id === choice) ?? offered[0]);
	const hasNoChoice = $derived(!isUnlink && !selected);
	const shouldCheck = $derived(props.assignment.kind === 'individual' && !hasNoChoice);
	const unlocks = $derived(
		isUnlink ? m.assessments_link_remove_unlocks() : m.assessments_link_replace_unlocks()
	);
	const isReady = $derived(!shouldCheck || isScored !== null);
	const label = $derived(isUnlink ? m.assessments_link_remove() : m.assessments_link_replace());
	const pendingLabel = $derived(isUnlink ? m.assessments_link_removing() : m.action_saving());
	const question = $derived(
		isUnlink
			? m.assessments_link_remove_question({ title: props.assignment.title })
			: m.assessments_link_replace_question({ title: props.assignment.title })
	);
	const warning = $derived(
		isUnlink
			? m.assessments_link_remove_warning({ name: props.linkedName })
			: m.assessments_link_replace_warning({ name: props.linkedName })
	);

	function failureOf(error: unknown): string {
		const code = failureCode(error);
		if (code !== 'assessment_scored') return (FAILURES[code] ?? m.failure_unexpected)();
		return isUnlink ? m.assessments_link_remove_scored() : m.assessments_link_replace_scored();
	}

	async function check() {
		isUnchecked = false;
		failure = '';
		const { sectionId, assignment } = props;
		try {
			const path = `/api/sections/${sectionId}/assignments/${assignment.id}/submissions`;
			isScored = (await apiRequest<StatusList>(path)).isScored;
		} catch (error) {
			isUnchecked = true;
			failure = failureOf(error);
		}
	}

	async function write(): Promise<string> {
		const { sectionId, assignment } = props;
		const path = `/api/sections/${sectionId}/assessment-links/${assignment.id}`;
		if (isUnlink) {
			await apiRequest(path, { method: 'DELETE' });
			return m.assessments_link_removed({ title: assignment.title });
		}
		const saved = m.assessments_saved({ name: selected?.name ?? '' });
		await apiRequest(path, { method: 'PUT', body: { assessmentId: selected?.id } });
		return saved;
	}

	async function confirm(event: SubmitEvent) {
		event.preventDefault();
		if (isPending || !isReady || hasNoChoice) return;
		isPending = true;
		failure = '';
		try {
			const message = await write();
			await props.onchanged();
			isDone = true;
			isOpen = false;
			toast.success(message);
		} catch (error) {
			await props.onchanged();
			failure = failureOf(error);
		} finally {
			isPending = false;
		}
	}

	function changeOpen(shouldOpen: boolean) {
		if (!isPending) isOpen = shouldOpen;
	}

	function restoreFocus(event: Event) {
		event.preventDefault();
		const { trigger, linked, add } = props.focusIds;
		const after = isUnlink ? add : linked;
		const targets = [isDone ? after : trigger, linked, add];
		const found = targets.map((target) => document.getElementById(target));
		found.find((element) => element !== null)?.focus();
	}

	$effect(() => {
		if (shouldCheck) void check();
	});
</script>

{#snippet choices()}
	{#if selected}
		<div class="flex flex-col gap-2">
			<Label for="{id}-choice">{m.assessments_choice_label()}</Label>
			<select
				id="{id}-choice"
				bind:value={() => selected.id, (next) => (choice = next)}
				class={SELECT}
			>
				{#each offered as other (other.id)}
					<option value={other.id}>{other.name}</option>
				{/each}
			</select>
		</div>
	{:else}
		<p>{m.assessments_link_none_free()}</p>
	{/if}
{/snippet}

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Content onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug wrap-anywhere">{question}</Dialog.Title>
		<Dialog.Description class="wrap-anywhere">{warning}</Dialog.Description>
		<form class="flex min-w-0 flex-col gap-4" novalidate onsubmit={confirm}>
			{#if !isUnlink}{@render choices()}{/if}
			<div role="status" class="font-medium empty:hidden">
				{#if isScored}
					<p>{unlocks}</p>
				{:else if !isReady && !isUnchecked}
					<p>{m.assessments_link_checking()}</p>
				{/if}
			</div>
			<div role="alert" class="empty:hidden">
				{#if isUnchecked}
					<p>{m.assessments_link_check_failed()}</p>
				{/if}
				{#if failure}
					<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
				{/if}
			</div>
			<div class="flex flex-wrap justify-end gap-2">
				<Button variant="outline" onclick={() => changeOpen(false)}>{m.action_cancel()}</Button>
				{#if isUnchecked}
					<Button variant="outline" onclick={check}>{m.action_retry()}</Button>
				{:else if !hasNoChoice}
					<Button
						type="submit"
						aria-disabled={isPending || !isReady}
						class="aria-disabled:opacity-70"
					>
						{isPending ? pendingLabel : label}
					</Button>
				{/if}
			</div>
		</form>
		<p role="status" class="sr-only">{isPending ? pendingLabel : ''}</p>
	</Dialog.Content>
</Dialog.Root>
