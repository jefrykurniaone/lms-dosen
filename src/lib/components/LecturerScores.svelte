<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { resolve } from '$app/paths';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import AssessmentDialog from '#lib/components/AssessmentDialog.svelte';
	import AssessmentList from '#lib/components/AssessmentList.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentSummary } from '#lib/server/assignments.ts';
	import type { SchemeAssessment, SchemeView } from '#lib/server/grading-schemes.ts';

	type Opening = {
		assessment?: SchemeAssessment & { componentId: string };
		assignment?: AssignmentSummary;
		returnTo: string[];
	};

	let { sectionId }: Readonly<{ sectionId: string }> = $props();

	const id = $props.id();
	const session = getSessionState();

	let view = $state.raw<SchemeView | null>(null);
	let assignments = $state.raw<AssignmentSummary[]>([]);
	let hasFailed = $state(false);
	let opening = $state.raw<Opening | null>(null);

	const linkedIds = $derived(
		(view?.scheme?.components ?? []).flatMap(({ assessments }) =>
			assessments.map(({ assignmentId }) => assignmentId)
		)
	);
	const unlinked = $derived(assignments.filter((other) => !linkedIds.includes(other.id)));

	async function fetchScores(): Promise<[SchemeView, AssignmentSummary[]]> {
		const base = `/api/sections/${sectionId}`;
		const latest = await apiRequest<SchemeView>(`${base}/grading-scheme`);
		if (!latest.scheme) return [latest, []];
		const listed = await apiRequest<{ assignments: AssignmentSummary[] }>(`${base}/assignments`);
		return [latest, listed.assignments];
	}

	async function load() {
		try {
			[view, assignments] = await fetchScores();
			hasFailed = false;
		} catch (error) {
			if (failureCode(error) === 'unauthenticated') session.user = null;
			hasFailed = true;
		}
	}

	function add() {
		opening = { returnTo: [`${id}-add`] };
	}

	function edit(assessment: SchemeAssessment & { componentId: string }, returnId: string) {
		opening = { assessment, returnTo: [returnId] };
	}

	function link(assignment: AssignmentSummary) {
		opening = { assignment, returnTo: [`${id}-link-${assignment.id}`, `${id}-unlinked`] };
	}

	$effect(() => {
		void load();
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

<section aria-labelledby={id}>
	<h2 {id} class="px-4 py-3 font-semibold">{m.scores_heading()}</h2>
	{#if hasFailed}
		<div role="alert" class="flex flex-col items-start gap-3 border-t px-4 py-4">
			<p>{m.assessments_load_failed()}</p>
			<Button variant="outline" onclick={load}>{m.action_retry()}</Button>
		</div>
	{/if}
	{#if view?.scheme}
		<div class="flex flex-wrap gap-2 border-t px-4 py-3">
			<Button id="{id}-add" onclick={add}>
				<PlusIcon aria-hidden="true" />
				{m.assessments_add()}
			</Button>
			{@render schemeLink()}
		</div>
		<AssessmentList components={view.scheme.components} onedit={edit} />
		{@render missing()}
	{:else if view}
		<div class="flex flex-col items-start gap-3 border-t px-4 py-6">
			<p class="text-muted-foreground">{m.scores_empty()}</p>
			{@render schemeLink()}
		</div>
	{:else if !hasFailed}
		<p role="status" class="border-t px-4 py-6 text-muted-foreground">{m.session_loading()}</p>
	{/if}
</section>

{#key opening}
	{#if opening && view?.scheme}
		<AssessmentDialog
			{sectionId}
			scheme={view.scheme}
			parallelSections={view.parallelSections}
			{...opening}
			onchanged={load}
		/>
	{/if}
{/key}
