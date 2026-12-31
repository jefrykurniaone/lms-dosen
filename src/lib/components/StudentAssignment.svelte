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

	type Props = { sectionId: string; assignment: AssignmentView; onrefused: () => void };

	let { sectionId, assignment, onrefused }: Readonly<Props> = $props();

	const id = $props.id();
	const headingId = `${id}-heading`;
	const receiptId = `${id}-receipt`;
	const replaceId = `${id}-replace`;
	const formTitleId = `${id}-form-title`;
	const REFUSED_BY_STATE = new Set([
		'submission_changed',
		'submission_locked',
		'submission_graded',
		'assignment_closed',
		'group_required'
	]);
	const session = getSessionState();

	let current = $state.raw<OwnSubmission | null>(null);
	let hasFailed = $state(false);
	let isReplacing = $state(false);
	let refusal = $state('');

	const path = $derived(`/api/sections/${sectionId}/assignments/${assignment.id}/submissions/mine`);

	function takesWork({ state }: OwnSubmission): boolean {
		return state === 'open' || state === 'late';
	}

	function explanationOf({ state, submission }: OwnSubmission): string {
		const closed = submission ? m.submissions_closed : m.submissions_closed_empty;
		const graded = submission ? m.submissions_graded : m.submissions_graded_empty;
		const explanations = {
			open: () => '',
			late: m.submissions_still_accepted,
			locked: m.submissions_locked,
			graded,
			closed,
			ungrouped: m.submissions_group_required
		};
		return explanations[state]();
	}

	function moveNotice(latest: OwnSubmission, group: string, hasUnsent: boolean): string {
		const isOpen = takesWork(latest);
		const parts = [
			m.submissions_moved({ group }),
			latest.submission ? m.submissions_moved_answer({ group }) : '',
			isOpen && hasUnsent ? m.submissions_moved_unsent({ group }) : '',
			isOpen ? '' : explanationOf(latest)
		];
		return parts.filter(Boolean).join(' ');
	}

	function changeNotice(before: OwnSubmission | null, latest: OwnSubmission): string {
		const seen = before?.submission;
		if (!takesWork(latest)) {
			const lead = seen ? m.submissions_replacement_not_sent() : m.submissions_not_sent();
			return `${lead} ${explanationOf(latest)}`;
		}
		const { submission } = latest;
		if (!submission || submission.revision === seen?.revision) return m.submissions_try_again();
		return m.submissions_changed({ name: submission.submittedBy.name });
	}

	function noticeOf(before: OwnSubmission | null, latest: OwnSubmission, hasUnsent: boolean) {
		const { group } = latest;
		if (group && group.id !== before?.group?.id) return moveNotice(latest, group.name, hasUnsent);
		return changeNotice(before, latest);
	}

	async function load(address: string) {
		hasFailed = false;
		refusal = '';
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

	async function showRefusal() {
		await tick();
		const heading = document.getElementById(headingId);
		heading?.focus({ preventScroll: true });
		heading?.scrollIntoView({ block: 'start' });
	}

	async function replace() {
		isReplacing = true;
		await focus(formTitleId);
	}

	function contentOf(shown: OwnSubmission | null): string[] {
		const items = shown?.submission?.items ?? [];
		return items.map((item) => ('file' in item ? item.file.id : item.url));
	}

	async function showSent(answer: OwnSubmission): Promise<null> {
		current = answer;
		isReplacing = false;
		refusal = '';
		await focus(receiptId);
		return null;
	}

	async function showLatest(sent: SentItem[]) {
		const before = current;
		const latest = await apiRequest<OwnSubmission>(path);
		const content = sent.map((item) => ('fileId' in item ? item.fileId : item.url));
		const stored = contentOf(latest);
		const known = [...contentOf(before), ...stored];
		if (JSON.stringify(stored) === JSON.stringify(content)) return showSent(latest);
		current = latest;
		isReplacing = takesWork(latest) && latest.submission !== null;
		const hasUnsent = content.some((item) => !known.includes(item));
		refusal = noticeOf(before, latest, hasUnsent);
		await showRefusal();
		return { latest, known };
	}

	async function send(items: SentItem[]) {
		const revision = current?.submission?.revision ?? null;
		const body = { revision, groupId: current?.group?.id ?? null, items };
		try {
			return await showSent(await apiRequest<OwnSubmission>(path, { method: 'PUT', body }));
		} catch (error) {
			if (!REFUSED_BY_STATE.has(failureCode(error))) throw error;
			onrefused();
			return showLatest(items);
		}
	}

	async function cancel() {
		isReplacing = false;
		refusal = '';
		await focus(replaceId);
	}

	$effect(() => {
		void load(path);
	});
</script>

{#snippet content(shown: OwnSubmission)}
	<div role="alert" class="empty:hidden">
		{#if refusal}
			<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{refusal}</p>
		{/if}
	</div>
	{#if shown.group}
		<div>
			<p class="wrap-anywhere">
				<span class="font-medium">{shown.group.name}:</span>
				{shown.group.members.map(({ name }) => name).join(', ')}
			</p>
			<p class="text-muted-foreground">{m.submissions_group_shared()}</p>
		</div>
	{/if}
	{#if shown.submission}
		<SubmissionReceipt headingId={receiptId} {sectionId} submission={shown.submission} />
	{/if}
	{#if explanationOf(shown) && (!refusal || takesWork(shown))}
		<p>{explanationOf(shown)}</p>
	{/if}
	{#if takesWork(shown) && (isReplacing || !shown.submission)}
		<SubmissionEditor
			{sectionId}
			submission={shown.submission}
			titleId={formTitleId}
			onsend={send}
			oncancel={cancel}
		/>
	{:else if takesWork(shown)}
		<Button id={replaceId} variant="outline" class="self-start" onclick={replace}>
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
		class="scroll-mt-4 self-start rounded-md font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
