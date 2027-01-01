<script lang="ts">
	import { getContext, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import SubmissionItems from '#lib/components/SubmissionItems.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { AssignmentKind } from '#lib/server/db/coursework-schema.ts';
	import type { StatusList, StatusRow, SubmissionStatus } from '#lib/server/submission-status.ts';
	import { formatWib } from '#lib/wib-time.ts';

	type Props = {
		sectionId: string;
		assignmentId: string;
		kind: AssignmentKind;
		onreload: () => Promise<void>;
	};
	type Filter = 'all' | SubmissionStatus;
	type Opened = {
		lastRead: { assignmentId: string; ownerId: string; address: string } | null;
	};

	let { sectionId, assignmentId, kind, onreload }: Readonly<Props> = $props();

	const id = $props.id();
	const session = getSessionState();
	const opened = getContext<Opened>('opened-section');
	const ALL = 'all';
	const FILTER_PARAMETER = 'status' as const;
	const ROW_PREFIX = 'owner-';
	const FILTERS: { value: Filter; label: () => string }[] = [
		{ value: ALL, label: () => m.submissions_filter_all() },
		{ value: 'submitted', label: () => m.submissions_filter_submitted() },
		{ value: 'late', label: () => m.submissions_late() },
		{ value: 'missing', label: () => m.submissions_filter_missing() }
	];
	const STATUS_TEXTS: Record<SubmissionStatus, () => string> = {
		submitted: () => m.submissions_row_submitted(),
		late: () => m.submissions_late(),
		missing: () => m.submissions_row_missing()
	};
	const FAILURES: Record<string, () => string> = {
		assignment_not_found: () => m.assignments_missing(),
		section_not_found: () => m.section_missing_description(),
		network_error: () => m.failure_network(),
		unauthenticated: () => m.failure_session_ended()
	};

	let list = $state.raw<StatusList | null>(null);
	let isLoading = $state(false);
	let failure = $state('');
	let reloaded = $state('');
	let reads = 0;

	const filter = $derived(filterOf(page.url.searchParams.get(FILTER_PARAMETER)));
	const rows = $derived(list?.submissions ?? []);
	const shown = $derived(rows.filter((row) => isShownBy(filter, row)));

	function filterOf(sent: string | null): Filter {
		return FILTERS.find(({ value }) => value === sent)?.value ?? ALL;
	}

	function labelOf(wanted: Filter): string {
		return FILTERS.find(({ value }) => value === wanted)!.label();
	}

	function isShownBy(wanted: Filter, { status }: StatusRow): boolean {
		return wanted === ALL || wanted === status;
	}

	function queryOf(wanted: Filter) {
		return wanted === ALL ? '' : (`?${FILTER_PARAMETER}=${wanted}` as const);
	}

	function listAddress(wanted: Filter, hash: '' | `#${string}` = '') {
		return resolve(`/sections/[sectionId]/assignments/[assignmentId]${queryOf(wanted)}${hash}`, {
			sectionId,
			assignmentId
		});
	}

	function markRow(ownerId: string): string {
		const address = listAddress(filter, `#${ROW_PREFIX}${ownerId}`);
		void goto(address, { replace: true, shallow: true });
		return address;
	}

	function marksRow(ownerId: string) {
		return (article: HTMLElement) => {
			const mark = (event: MouseEvent) => {
				if (!(event.target as Element).closest('a')) return;
				opened.lastRead = { assignmentId, ownerId, address: markRow(ownerId) };
			};
			article.addEventListener('click', mark);
			return () => article.removeEventListener('click', mark);
		};
	}

	async function restoreRow() {
		const marked = location.hash.slice(1);
		if (!marked.startsWith(ROW_PREFIX)) return;
		const read = opened.lastRead?.assignmentId === assignmentId ? opened.lastRead : null;
		opened.lastRead = null;
		const ownerId = read?.ownerId ?? marked.slice(ROW_PREFIX.length);
		await tick();
		const row = document.getElementById(`${ROW_PREFIX}${ownerId}`);
		if (!row) return;
		row.scrollIntoView({ block: 'center' });
		row.focus({ preventScroll: true });
		if (row.id !== marked) markRow(ownerId);
	}

	function explain(error: unknown): string {
		const code = failureCode(error);
		if (code === 'unauthenticated') session.user = null;
		const text = FAILURES[code]?.() ?? m.failure_unexpected();
		return `${m.submissions_list_failed()} ${text}`;
	}

	async function answer(): Promise<() => void> {
		try {
			const path = `/api/sections/${sectionId}/assignments/${assignmentId}/submissions`;
			const latest = await apiRequest<StatusList>(path);
			return () => {
				list = latest;
				failure = '';
			};
		} catch (error) {
			const explanation = explain(error);
			return () => void (failure = explanation);
		}
	}

	export async function read(): Promise<() => void> {
		reads += 1;
		const turn = reads;
		const show = await answer();
		return () => {
			if (turn === reads) show();
		};
	}

	async function reload() {
		if (isLoading) return;
		isLoading = true;
		reloaded = '';
		await onreload();
		isLoading = false;
		if (!failure) reloaded = m.submissions_list_reloaded();
	}

	void read().then((show) => {
		show();
		return restoreRow();
	});
</script>

{#snippet facts({ owner, submittedAt, submittedBy, items }: StatusRow)}
	{#if owner.kind === 'group'}
		<p class="wrap-anywhere text-muted-foreground">
			{owner.members.length > 0
				? m.submissions_row_members({ names: owner.members.map(({ name }) => name).join(', ') })
				: m.submissions_row_no_members()}
		</p>
	{/if}
	{#if submittedAt && submittedBy}
		<p class="wrap-anywhere">
			<time datetime={submittedAt}>
				{m.submissions_time({ moment: formatWib(new Date(submittedAt), getLocale()) })}
			</time>
			{#if owner.kind === 'group'}
				<span class="block">{m.submissions_row_sender({ name: submittedBy.name })}</span>
			{/if}
		</p>
		<SubmissionItems {sectionId} {items} />
	{/if}
{/snippet}

{#snippet entry(row: StatusRow)}
	<article
		id="{ROW_PREFIX}{row.owner.id}"
		tabindex="-1"
		aria-labelledby="{id}-row-{row.owner.id}"
		class="flex min-w-0 flex-col items-start gap-2 border-b py-3 focus:outline-2 focus:-outline-offset-2 focus:outline-brand"
		{@attach marksRow(row.owner.id)}
	>
		<h4 id="{id}-row-{row.owner.id}" class="max-w-full font-medium wrap-anywhere">
			{row.owner.name}
			{#if row.owner.kind === 'student'}
				<span class="font-normal text-muted-foreground tabular-nums">
					{row.owner.studentNumber}
				</span>
			{/if}
		</h4>
		<p class={['font-medium', row.status === 'late' && 'text-destructive']}>
			{STATUS_TEXTS[row.status]()}
		</p>
		{#if row.isChangedAfterGrading}
			<p class="font-medium text-destructive">{m.submissions_row_changed_after_grading()}</p>
		{/if}
		{@render facts(row)}
		<a
			href={resolve(
				`/sections/[sectionId]/assignments/[assignmentId]/reading/[ownerId]${queryOf(filter)}`,
				{ sectionId, assignmentId, ownerId: row.owner.id }
			)}
			class="inline-block min-h-6 text-brand underline underline-offset-4"
			aria-label={m.reading_open_item({ name: row.owner.name })}
		>
			{m.reading_open()}
		</a>
	</article>
{/snippet}

{#snippet filters()}
	<fieldset class="min-w-0">
		<legend class="mb-2 text-muted-foreground">{m.submissions_filter_label()}</legend>
		<div class="flex flex-wrap gap-2">
			{#each FILTERS as { value, label } (value)}
				{const count = $derived(rows.filter((row) => isShownBy(value, row)).length)}
				<Button
					variant={filter === value ? 'default' : 'outline'}
					aria-pressed={filter === value}
					onclick={() => void goto(listAddress(value), { replace: true, reset: false })}
				>
					{m.submissions_filter_option({ label: label(), count })}
				</Button>
			{/each}
		</div>
	</fieldset>
{/snippet}

{#snippet ungrouped(students: StatusList['ungroupedStudents'])}
	<details>
		<summary class="min-h-6 cursor-pointer font-medium">
			{m.groups_ungrouped_heading({ count: students.length })}
		</summary>
		<ul class="mt-2 flex flex-col gap-1">
			{#each students as student (student.id)}
				<li class="wrap-anywhere">
					{student.name}
					<span class="text-muted-foreground tabular-nums">{student.studentNumber}</span>
				</li>
			{/each}
		</ul>
	</details>
{/snippet}

<section aria-labelledby="{id}-heading" class="flex max-w-2xl min-w-0 flex-col gap-4 border-t pt-4">
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h3 id="{id}-heading" class="font-medium">{m.submissions_list_heading()}</h3>
		{#if list || failure}
			<Button
				variant="outline"
				aria-disabled={isLoading}
				class="aria-disabled:opacity-70"
				onclick={reload}
			>
				{m.submissions_list_reload()}
			</Button>
		{/if}
	</div>
	<div role="alert" class="empty:hidden">
		{#if failure}<p>{failure}</p>{/if}
	</div>
	<p role="status" class="sr-only">{reloaded}</p>
	{#if list}
		{@render filters()}
		<p role="status" class="text-muted-foreground">
			{m.submissions_filter_result({
				label: labelOf(filter),
				shown: shown.length,
				total: rows.length
			})}
		</p>
		{#if rows.length === 0}
			<p>
				{kind === 'group' ? m.submissions_list_no_groups() : m.submissions_list_no_students()}
			</p>
		{:else}
			<div class="border-t">
				{#each shown as row (row.owner.id)}
					{@render entry(row)}
				{/each}
			</div>
		{/if}
		{#if list.ungroupedStudents.length > 0}
			{@render ungrouped(list.ungroupedStudents)}
		{/if}
	{:else if !failure}
		<p role="status" class="text-muted-foreground">{m.session_loading()}</p>
	{/if}
</section>
