<script lang="ts">
	import { tick } from 'svelte';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import SubmissionEditor from '#lib/components/SubmissionEditor.svelte';
	import SubmissionReceipt from '#lib/components/SubmissionReceipt.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentView } from '#lib/server/assignments.ts';
	import type { OwnSubmission, SentItem } from '#lib/server/submissions.ts';

	type Props = { sectionId: string; assignment: AssignmentView };

	let { sectionId, assignment }: Readonly<Props> = $props();

	const id = $props.id();
	const headingId = `${id}-heading`;
	const receiptId = `${id}-receipt`;
	const replaceId = `${id}-replace`;
	const REFUSED_BY_STATE = new Set([
		'submission_changed',
		'submission_locked',
		'assignment_closed',
		'group_required'
	]);
	const session = getSessionState();

	let current = $state.raw<OwnSubmission | null>(null);
	let hasFailed = $state(false);
	let isReplacing = $state(false);
	let isRefused = $state(false);

	const path = $derived(`/api/sections/${sectionId}/assignments/${assignment.id}/submissions/mine`);

	function takesWork({ state }: OwnSubmission): boolean {
		return state === 'open' || state === 'late';
	}

	function explanationOf({ state, submission }: OwnSubmission): string {
		const closed = submission ? m.submissions_closed : m.submissions_closed_empty;
		const explanations = {
			open: () => '',
			late: m.submissions_still_accepted,
			locked: m.submissions_locked,
			closed,
			ungrouped: m.submissions_group_required
		};
		return explanations[state]();
	}

	async function load(address: string) {
		hasFailed = false;
		current = null;
		try {
			const answer = await apiRequest<OwnSubmission>(address);
			if (address === path) current = answer;
		} catch (error) {
			if (failureCode(error) === 'unauthenticated') session.user = null;
			hasFailed = address === path;
		}
	}

	async function focus(elementId: string) {
		await tick();
		document.getElementById(elementId)?.focus();
	}

	function contentOf(shown: OwnSubmission | null): string[] {
		const items = shown?.submission?.items ?? [];
		return items.map((item) => ('file' in item ? item.file.id : item.url));
	}

	async function showSent(answer: OwnSubmission): Promise<null> {
		current = answer;
		isReplacing = false;
		isRefused = false;
		await focus(receiptId);
		return null;
	}

	async function showLatest(sent: SentItem[]) {
		const latest = await apiRequest<OwnSubmission>(path);
		const content = sent.map((item) => ('fileId' in item ? item.fileId : item.url));
		const stored = contentOf(latest);
		const known = [...contentOf(current), ...stored];
		if (JSON.stringify(stored) === JSON.stringify(content)) return showSent(latest);
		current = latest;
		isReplacing = takesWork(latest) && latest.submission !== null;
		isRefused = !takesWork(latest);
		if (isRefused) await focus(headingId);
		return { latest, known };
	}

	async function send(items: SentItem[]) {
		const body = { revision: current?.submission?.revision ?? null, items };
		try {
			return await showSent(await apiRequest<OwnSubmission>(path, { method: 'PUT', body }));
		} catch (error) {
			if (REFUSED_BY_STATE.has(failureCode(error))) return showLatest(items);
			throw error;
		}
	}

	async function cancel() {
		isReplacing = false;
		await focus(replaceId);
	}

	$effect(() => {
		void load(path);
	});
</script>

{#snippet content(shown: OwnSubmission)}
	{#if shown.group}
		<div>
			<p class="wrap-anywhere">
				<span class="font-medium">{shown.group.name}:</span>
				{shown.group.members.map(({ name }) => name).join(', ')}
			</p>
			<p class="text-muted-foreground">{m.submissions_group_shared()}</p>
		</div>
	{/if}
	<div role="alert" class="empty:hidden">
		{#if isRefused}
			<p class="rounded-md border border-destructive px-3 py-2 text-destructive">
				{m.submissions_not_sent()}
				{explanationOf(shown)}
			</p>
		{/if}
	</div>
	{#if shown.submission}
		<SubmissionReceipt headingId={receiptId} {sectionId} submission={shown.submission} />
	{/if}
	{#if !isRefused && explanationOf(shown)}
		<p>{explanationOf(shown)}</p>
	{/if}
	{#if takesWork(shown) && (isReplacing || !shown.submission)}
		<SubmissionEditor {sectionId} submission={shown.submission} onsend={send} oncancel={cancel} />
	{:else if takesWork(shown)}
		<Button
			id={replaceId}
			variant="outline"
			class="self-start"
			onclick={() => (isReplacing = true)}
		>
			{m.submissions_replace()}
		</Button>
	{/if}
{/snippet}

<section
	aria-labelledby={headingId}
	class="flex w-full max-w-2xl min-w-0 flex-col gap-4 border-t pt-4"
>
	<h3
		id={headingId}
		tabindex="-1"
		class="self-start rounded-md font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
	>
		{assignment.kind === 'group' ? m.submissions_heading_group() : m.submissions_heading()}
	</h3>
	{#if current}
		{@render content(current)}
	{:else if hasFailed}
		<p role="alert">{m.submissions_failed()}</p>
		<Button variant="outline" class="self-start" onclick={() => load(path)}>
			{m.action_retry()}
		</Button>
	{:else}
		<p role="status" class="text-muted-foreground">{m.session_loading()}</p>
	{/if}
</section>
