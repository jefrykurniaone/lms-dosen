<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { ApiRequestError } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import LeaveDialog from '#lib/components/LeaveDialog.svelte';
	import SubmissionItemFields from '#lib/components/SubmissionItemFields.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { ITEMS_PER_SUBMISSION } from '#lib/file-rules.ts';
	import { discardUpload } from '#lib/file-upload.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { FileView } from '#lib/server/file-store.ts';
	import type { OwnSubmission, SentItem, SubmissionView } from '#lib/server/submissions.ts';
	import { youtubeLinkOf } from '#lib/youtube-link.ts';

	type Props = {
		sectionId: string;
		submission: SubmissionView | null;
		titleId: string;
		onsend: (items: SentItem[]) => Promise<{ latest: OwnSubmission; known: string[] } | null>;
		oncancel: () => void;
	};
	type Kind = 'kept' | 'upload' | 'link';
	type Row = {
		key: number;
		kind: Kind;
		file: FileView | null;
		isUploading: boolean;
		hasProblem: boolean;
		url: string;
		problem: string;
	};

	let { sectionId, submission, titleId, onsend, oncancel }: Readonly<Props> = $props();

	const UPLOAD = 'upload';
	const LINK = 'link';
	const id = $props.id();
	const addFileId = `${id}-add-file`;
	const MESSAGES: Record<string, () => string> = {
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		assignment_not_found: () => m.assignments_missing(),
		unauthenticated: () => m.failure_session_ended()
	};
	let nextKey = 0;

	let rows = $state(untrack(() => (submission ? rowsOf(submission) : [rowOf(UPLOAD)])));
	let failure = $state('');
	let isHeld = $state(false);
	let isPending = $state(false);
	let announcement = $state('');
	let isGone = false;

	const failed = $derived(rows.find((row) => row.hasProblem));
	const isUploading = $derived(rows.some((row) => row.isUploading));
	const held = $derived.by(() => {
		if (failed) return m.submissions_held_by_problem();
		return isUploading ? m.submissions_wait_upload() : '';
	});
	const excess = $derived(excessProblem(sendable().length));
	const message = $derived(failure || (isHeld ? held : '') || excess);
	const draft = $derived(JSON.stringify(rows.flatMap(draftOf)));
	const saved = $derived(
		JSON.stringify(
			(submission?.items ?? []).map((item) => ('file' in item ? item.file.id : item.url))
		)
	);
	const isAtRisk = $derived(isUploading || draft !== saved);

	const elementId = (row: Row | undefined) => `${id}-item-${row?.key}`;

	function rowOf(kind: Kind, file: FileView | null = null, url = ''): Row {
		nextKey += 1;
		const state = { isUploading: false, hasProblem: false, problem: '' };
		return { key: nextKey, kind, file, url, ...state };
	}

	function rowsOf({ items }: SubmissionView): Row[] {
		return items.map((item) =>
			'file' in item ? rowOf('kept', item.file) : rowOf(LINK, null, item.url)
		);
	}

	function draftOf({ file, url }: Row): string[] {
		if (file) return [file.id];
		return url.trim() ? [youtubeLinkOf(url) ?? url] : [];
	}

	async function focus(target: string) {
		await tick();
		document.getElementById(target)?.focus();
	}

	async function add(kind: Kind) {
		const row = rowOf(kind);
		rows.push(row);
		failure = '';
		await focus(elementId(row));
	}

	async function remove(row: Row, name: string) {
		rows = rows.filter(({ key }) => key !== row.key);
		failure = '';
		announcement = m.submissions_removed({ name });
		await focus(rows.length < ITEMS_PER_SUBMISSION ? addFileId : titleId);
	}

	function sendable(): Row[] {
		return rows.filter(({ kind, file }) => kind === LINK || file !== null);
	}

	function itemOf({ file, url }: Row): SentItem {
		return file ? { fileId: file.id } : { url: youtubeLinkOf(url) ?? url };
	}

	function linkProblem({ kind, url }: Row): string {
		if (kind !== LINK || youtubeLinkOf(url)) return '';
		return url.trim() === '' ? m.submissions_link_required() : m.submissions_link_invalid();
	}

	function countProblem(count: number): string {
		return count === 0 ? m.submissions_empty() : excessProblem(count);
	}

	function excessProblem(count: number): string {
		const maximum = ITEMS_PER_SUBMISSION;
		return count > maximum ? m.submissions_too_many({ maximum }) : '';
	}

	function keepUnsent(known: string[], latest: SubmissionView | null) {
		const unsent = sendable().filter((row) => {
			if (row.kind === UPLOAD) return !known.includes(row.file?.id ?? '');
			return row.kind === LINK && !known.includes(youtubeLinkOf(row.url) ?? row.url);
		});
		const next = [...(latest ? rowsOf(latest) : []), ...unsent];
		rows = next.length > 0 ? next : [rowOf(UPLOAD)];
	}

	function discardUploads() {
		for (const { kind, file } of rows) {
			if (kind === UPLOAD && file) void discardUpload(sectionId, file.id);
		}
	}

	async function showFields({ fields }: ApiRequestError, sent: Row[]) {
		const refused = fields.flatMap(({ field }) => sent[Number(field.split('.')[1])] ?? []);
		for (const row of refused) {
			if (row.kind === LINK) row.problem = m.submissions_link_invalid();
			row.file = null;
		}
		const hasLostFile = refused.some(({ kind }) => kind !== LINK);
		failure = hasLostFile ? m.submissions_file_gone() : m.failure_unexpected();
		rows = rows.filter(({ kind, file }) => kind !== 'kept' || file !== null);
		await focus(elementId(refused[0]));
	}

	async function explain(error: unknown, sent: Row[]) {
		if (error instanceof ApiRequestError && error.fields.length > 0) return showFields(error, sent);
		failure = (MESSAGES[failureCode(error)] ?? m.failure_unexpected)();
	}

	async function send(sent: Row[]) {
		isPending = true;
		try {
			const refused = await onsend(sent.map(itemOf));
			if (!refused) return;
			if (isGone) return discardUploads();
			keepUnsent(refused.known, refused.latest.submission);
		} catch (error) {
			if (isGone) return discardUploads();
			await explain(error, sent);
		} finally {
			isPending = false;
		}
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		failure = '';
		isHeld = held !== '';
		if (failed) return void focus(elementId(failed));
		if (isUploading) return;
		for (const row of rows) row.problem = linkProblem(row);
		const wrong = rows.find(({ problem }) => problem);
		if (wrong) return void focus(elementId(wrong));
		const sent = sendable();
		failure = countProblem(sent.length);
		if (!failure) void send(sent);
	}

	$effect(() => {
		if (held === '') isHeld = false;
	});

	onDestroy(() => {
		isGone = true;
		if (!isPending) discardUploads();
	});
</script>

<form novalidate onsubmit={submit} class="flex min-w-0 flex-col gap-5">
	<SubmissionItemFields
		{sectionId}
		{elementId}
		{addFileId}
		{titleId}
		legend={submission ? m.submissions_replace() : m.submissions_choose()}
		bind:rows
		onadd={add}
		onremove={remove}
	/>
	<div role="alert" class="empty:hidden">
		{#if message}
			<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{message}</p>
		{/if}
	</div>
	<p id="{id}-unsent">
		{submission ? m.submissions_unsent_replacement() : m.submissions_unsent()}
	</p>
	<div class="flex flex-wrap gap-2">
		<Button
			type="submit"
			aria-disabled={isUploading || isPending}
			aria-describedby="{id}-unsent"
			class="aria-disabled:opacity-70"
		>
			{isPending ? m.submissions_sending() : m.submissions_send()}
		</Button>
		{#if submission}
			<Button variant="outline" onclick={oncancel}>{m.action_cancel()}</Button>
		{/if}
	</div>
	<p role="status" class="sr-only">{isPending ? m.submissions_sending() : announcement}</p>
</form>
<LeaveDialog
	{isAtRisk}
	title={m.submissions_leave_title()}
	body={m.submissions_leave_body()}
	stayLabel={m.submissions_leave_stay()}
	leaveLabel={m.submissions_leave_go()}
/>
