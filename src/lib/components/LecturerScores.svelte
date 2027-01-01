<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import { resolve } from '$app/paths';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import AssessmentDialog from '#lib/components/AssessmentDialog.svelte';
	import AssessmentList from '#lib/components/AssessmentList.svelte';
	import LeaveDialog from '#lib/components/LeaveDialog.svelte';
	import ScoreTable from '#lib/components/ScoreTable.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import {
		keyOf,
		ScoreQueue,
		type QueuedScore,
		type QueuedScores,
		type RefusedScore
	} from '#lib/scoring/score-queue.ts';
	import {
		columnsOf,
		namesOf,
		sheetOf,
		withSaved,
		type AssessmentColumn,
		type SavedScore,
		type ScoreSheet
	} from '#lib/scoring/score-sheet.ts';
	import { formatHundredths } from '#lib/scoring/score-text.ts';
	import type { AssignmentSummary } from '#lib/server/assignments.ts';
	import type { SchemeView } from '#lib/server/grading-schemes.ts';
	import type { SectionScores } from '#lib/server/section-scores.ts';

	type Opening = {
		assessment?: AssessmentColumn;
		assignment?: AssignmentSummary;
		returnTo: string[];
	};

	let { sectionId }: Readonly<{ sectionId: string }> = $props();

	const id = $props.id();
	const session = getSessionState();
	const drafts = new SvelteSet<string>();
	let loads = 0;

	let sheet = $state.raw<ScoreSheet | null>(null);
	let isLoaded = $state(false);
	let assignments = $state.raw<AssignmentSummary[]>([]);
	let hasFailed = $state(false);
	let opening = $state.raw<Opening | null>(null);
	let queued = $state.raw<QueuedScores>(new Map());
	let outcome = $state.raw<QueuedScore | null>(null);

	const base = $derived(`/api/sections/${sectionId}`);
	const queue = $derived(queueFor(sectionId));
	const columns = $derived(sheet ? columnsOf(sheet) : []);
	const unlinked = $derived(
		assignments.filter((other) => !columns.some(({ assignmentId }) => assignmentId === other.id))
	);
	const isAtRisk = $derived(queued.size > 0 || drafts.size > 0);

	function queueFor(queuedId: string): ScoreQueue {
		const whileOpen =
			<Value,>(show: (value: Value) => void) =>
			(value: Value) => {
				if (queuedId === sectionId) show(value);
			};
		return new ScoreQueue({
			sectionId: queuedId,
			sheet: () => sheet,
			onchange: whileOpen((latest) => (queued = latest)),
			onsaved: whileOpen(showSaved),
			onfailed: whileOpen((failed) => (outcome = failed)),
			onrefused: whileOpen((refused) => void explainRefusal(refused))
		});
	}

	function showSaved(saved: SavedScore) {
		sheet = sheet && withSaved(sheet, saved);
		outcome = { target: saved.target, value: saved.value, failure: null };
	}

	async function explainRefusal({ target, value, code }: RefusedScore) {
		const names = (sheet && namesOf(sheet, target)) ?? {
			owner: m.scores_unknown_owner(),
			assessment: m.scores_unknown_assessment()
		};
		const text = value === null ? m.scores_empty_value() : formatHundredths(value, getLocale());
		const explain = code === 'group_changed' ? m.scores_group_changed : m.scores_target_gone;
		await load();
		const message = explain({ ...names, value: text });
		toast.error(message, { duration: Number.POSITIVE_INFINITY, id: keyOf(target) });
	}

	async function fetchScores(address: string) {
		const { scheme } = await apiRequest<SchemeView>(`${address}/grading-scheme`);
		if (!scheme) return { latest: null, listed: [] };
		const [latest, answer] = await Promise.all([
			queue.read(async () => sheetOf(await apiRequest<SectionScores>(`${address}/scores`))),
			apiRequest<{ assignments: AssignmentSummary[] }>(`${address}/assignments`)
		]);
		return { latest, listed: answer.assignments };
	}

	async function load(): Promise<boolean> {
		loads += 1;
		const turn = loads;
		try {
			const { latest, listed } = await fetchScores(base);
			if (turn !== loads) return false;
			sheet = latest;
			assignments = listed;
			isLoaded = true;
			hasFailed = false;
			return true;
		} catch (error) {
			const hasEnded = failureCode(error) === 'unauthenticated';
			if (hasEnded && !isAtRisk) session.user = null;
			if (turn === loads) hasFailed = true;
			return false;
		}
	}

	function start() {
		sheet = null;
		isLoaded = false;
		queued = new Map();
		outcome = null;
		void load();
	}

	function edit(assessment: AssessmentColumn, returnId: string) {
		opening = { assessment, returnTo: [returnId] };
	}

	function markDraft(inputId: string, isDraft: boolean) {
		if (isDraft) drafts.add(inputId);
		else drafts.delete(inputId);
	}

	function link(assignment: AssignmentSummary) {
		opening = { assignment, returnTo: [`${id}-link-${assignment.id}`, `${id}-unlinked`] };
	}

	$effect(() => {
		void sectionId;
		untrack(start);
	});
</script>

{#snippet schemeLink()}
	<Button variant="outline" href={resolve('/sections/[sectionId]/scores/scheme', { sectionId })}>
		{m.scores_scheme_link()}
	</Button>
{/snippet}

{#snippet missing()}
	<div class="border-t px-4 py-3">
		<h3 id="{id}-unlinked" tabindex="-1" class="rounded-sm font-medium">
			{m.assessments_unlinked_heading()}
		</h3>
		{#if unlinked.length === 0}
			<p class="mt-1 text-muted-foreground">{m.assessments_unlinked_none()}</p>
		{:else}
			<ul class="mt-1">
				{#each unlinked as assignment (assignment.id)}
					<li class="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
						<a
							href={resolve('/sections/[sectionId]/assignments/[assignmentId]', {
								sectionId,
								assignmentId: assignment.id
							})}
							class="inline-flex min-h-6 min-w-0 flex-1 basis-40 items-center rounded-sm wrap-anywhere text-brand underline-offset-4 hover:underline"
						>
							{assignment.title}
						</a>
						<Button
							id="{id}-link-{assignment.id}"
							variant="outline"
							size="sm"
							aria-label={m.assessments_link_add_item({ title: assignment.title })}
							onclick={() => link(assignment)}
						>
							{m.assessments_link_add()}
						</Button>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
{/snippet}

{#snippet scores(shown: ScoreSheet)}
	{#if columns.length === 0}
		<p class="border-t px-4 py-4 text-muted-foreground">{m.scores_no_assessments()}</p>
	{:else if shown.students.length === 0}
		<p class="border-t px-4 py-4 text-muted-foreground">{m.scores_no_students()}</p>
	{:else}
		<ScoreTable
			{sectionId}
			sheet={shown}
			{queue}
			{queued}
			{outcome}
			ondraft={markDraft}
			onedit={edit}
			onreload={load}
		/>
	{/if}
	<AssessmentList components={shown.scheme.components} onedit={edit} />
	{@render missing()}
{/snippet}

<section aria-labelledby={id}>
	<div class="flex flex-wrap items-center gap-2 px-4 py-3">
		<h2 {id} class="flex-1 basis-40 font-semibold">{m.scores_heading()}</h2>
		{#if sheet}
			<Button
				id="{id}-add"
				variant="outline"
				onclick={() => (opening = { returnTo: [`${id}-add`] })}
			>
				<PlusIcon aria-hidden="true" />
				{m.assessments_add()}
			</Button>
			{@render schemeLink()}
		{/if}
	</div>
	{#if hasFailed}
		<div role="alert" class="flex flex-col items-start gap-3 border-t px-4 py-4">
			<p>{m.scores_load_failed()}</p>
			<Button variant="outline" onclick={load}>{m.action_retry()}</Button>
		</div>
	{/if}
	{#if sheet}
		{@render scores(sheet)}
	{:else if isLoaded}
		<div class="flex flex-col items-start gap-3 border-t px-4 py-6">
			<p class="text-muted-foreground">{m.scores_empty()}</p>
			{@render schemeLink()}
		</div>
	{:else if !hasFailed}
		<p role="status" class="border-t px-4 py-6 text-muted-foreground">{m.session_loading()}</p>
	{/if}
</section>

{#key opening}
	{#if opening && sheet}
		<AssessmentDialog
			{sectionId}
			scheme={sheet.scheme}
			parallelSections={sheet.parallelSections}
			{...opening}
			onchanged={async () => void (await load())}
		/>
	{/if}
{/key}

<LeaveDialog
	{isAtRisk}
	title={m.scores_leave_title()}
	body={m.scores_leave_body()}
	stayLabel={m.scores_leave_stay()}
	leaveLabel={m.scores_leave_go()}
	shouldLeaveOnceSafe
/>
