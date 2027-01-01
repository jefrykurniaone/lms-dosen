<script lang="ts">
	import { resolve } from '$app/paths';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import AssessmentDialog from '#lib/components/AssessmentDialog.svelte';
	import AssessmentLinkDialog from '#lib/components/AssessmentLinkDialog.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentView } from '#lib/server/assignments.ts';
	import type { SchemeView } from '#lib/server/grading-schemes.ts';

	type Props = { sectionId: string; assignment: Pick<AssignmentView, 'id' | 'title' | 'kind'> };
	type Change = 'replace' | 'unlink';

	let { sectionId, assignment }: Readonly<Props> = $props();

	const id = $props.id();
	const session = getSessionState();

	let view = $state.raw<SchemeView | null>(null);
	let hasFailed = $state(false);
	let opening = $state.raw<{ returnTo: string[] } | null>(null);
	let changing = $state.raw<{ change: Change; linkedName: string } | null>(null);

	const linked = $derived(linkedOf(view));

	function linkedOf(shown: SchemeView | null): { name: string; component: string } | null {
		for (const component of shown?.scheme?.components ?? []) {
			const found = component.assessments.find((other) => other.assignmentId === assignment.id);
			if (found) return { name: found.name, component: component.name };
		}
		return null;
	}

	async function load() {
		try {
			view = await apiRequest<SchemeView>(`/api/sections/${sectionId}/grading-scheme`);
			hasFailed = false;
		} catch (error) {
			if (failureCode(error) === 'unauthenticated') session.user = null;
			hasFailed = true;
		}
	}

	function open() {
		opening = { returnTo: [`${id}-add`, `${id}-linked`] };
	}

	function change(next: Change, linkedName: string) {
		changing = { change: next, linkedName };
	}

	function focusIdsOf(next: Change) {
		return { trigger: `${id}-${next}`, linked: `${id}-linked`, add: `${id}-add` };
	}

	$effect(() => {
		void load();
	});
</script>

<div class="flex flex-col items-start gap-2 border-t pt-4 empty:hidden">
	{#if hasFailed}
		<div role="alert" class="flex flex-col items-start gap-2">
			<p>{m.assessments_load_failed()}</p>
			<Button variant="outline" onclick={load}>{m.action_retry()}</Button>
		</div>
	{/if}
	{#if linked}
		<p id="{id}-linked" tabindex="-1" class="rounded-sm wrap-anywhere">
			{m.assessments_linked(linked)}
		</p>
		<div class="flex flex-wrap gap-2">
			<Button
				id="{id}-replace"
				variant="outline"
				aria-describedby="{id}-linked"
				onclick={() => change('replace', linked.name)}
			>
				{m.assessments_link_replace()}
			</Button>
			<Button
				id="{id}-unlink"
				variant="outline"
				aria-describedby="{id}-linked"
				onclick={() => change('unlink', linked.name)}
			>
				{m.assessments_link_remove()}
			</Button>
		</div>
	{:else if view?.scheme}
		<Button id="{id}-add" variant="outline" onclick={open}>{m.assessments_link_add()}</Button>
	{:else if view}
		<p>{m.assessments_no_scheme()}</p>
		<Button
			variant="link"
			class="px-0"
			href={resolve('/sections/[sectionId]/scores/scheme', { sectionId })}
		>
			{m.scores_scheme_link()}
		</Button>
	{/if}
</div>

{#key opening}
	{#if opening && view?.scheme}
		<AssessmentDialog
			{sectionId}
			{assignment}
			scheme={view.scheme}
			parallelSections={view.parallelSections}
			returnTo={opening.returnTo}
			onchanged={load}
		/>
	{/if}
{/key}

{#key changing}
	{#if changing && view?.scheme}
		<AssessmentLinkDialog
			{sectionId}
			{assignment}
			{...changing}
			scheme={view.scheme}
			focusIds={focusIdsOf(changing.change)}
			onchanged={load}
		/>
	{/if}
{/key}
