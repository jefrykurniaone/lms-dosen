<script lang="ts">
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import { getContext } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { apiRequest, ApiRequestError } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import AssignmentFacts from '#lib/components/AssignmentFacts.svelte';
	import FileLink from '#lib/components/FileLink.svelte';
	import LecturerAssignment from '#lib/components/LecturerAssignment.svelte';
	import StudentAssignment from '#lib/components/StudentAssignment.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentView } from '#lib/server/assignments.ts';

	const opened = getContext<{ readonly label: string }>('opened-section');
	const session = getSessionState();

	let assignment = $state<AssignmentView | null>(null);
	let status = $state<'loading' | 'ready' | 'missing' | 'failed'>('loading');

	const sectionId = $derived(String(page.params.sectionId));
	const assignmentId = $derived(String(page.params.assignmentId));

	function isShown(section: string, requested: string): boolean {
		return page.params.sectionId === section && page.params.assignmentId === requested;
	}

	function fetchAssignment(section: string, requested: string) {
		const path = `/api/sections/${section}/assignments/${requested}`;
		return apiRequest<{ assignment: AssignmentView }>(path);
	}

	function signOutIfEnded(code: string) {
		if (code === 'unauthenticated') session.user = null;
	}

	async function load(section: string, requested: string) {
		status = 'loading';
		assignment = null;
		try {
			const answer = await fetchAssignment(section, requested);
			if (!isShown(section, requested)) return;
			assignment = answer.assignment;
			status = 'ready';
		} catch (error) {
			const code = failureCode(error);
			signOutIfEnded(code);
			if (!isShown(section, requested)) return;
			status = code === 'assignment_not_found' ? 'missing' : 'failed';
		}
	}

	async function reread() {
		const [section, requested] = [sectionId, assignmentId];
		try {
			const answer = await fetchAssignment(section, requested);
			if (isShown(section, requested)) assignment = answer.assignment;
		} catch (error) {
			const code = error instanceof ApiRequestError ? error.code : String(error);
			signOutIfEnded(code);
			console.error(`Rereading the assignment failed: ${code}`, error);
		}
	}

	function showChanged(changed: AssignmentView) {
		assignment = changed;
	}

	$effect(() => {
		void load(sectionId, assignmentId);
	});
</script>

<svelte:head>
	<title>
		{assignment
			? m.assignments_page_title({ title: assignment.title, name: opened.label })
			: m.assignments_title({ name: opened.label })}
	</title>
</svelte:head>

{#snippet content(shown: AssignmentView)}
	<h2 class="text-lg font-semibold wrap-anywhere">{shown.title}</h2>
	<AssignmentFacts assignment={shown} />
	<div>
		<h3 class="font-medium">{m.assignments_instructions_heading()}</h3>
		{#if shown.instructions}
			<p class="mt-1 wrap-anywhere whitespace-pre-wrap">{shown.instructions}</p>
		{:else}
			<p class="mt-1 text-muted-foreground">{m.assignments_no_instructions()}</p>
		{/if}
	</div>
	{#if shown.attachments.length > 0}
		<div>
			<h3 class="font-medium">{m.assignments_attachments_heading()}</h3>
			<ul class="mt-2 flex flex-col gap-3">
				{#each shown.attachments as file (file.id)}
					<li><FileLink {sectionId} {file} /></li>
				{/each}
			</ul>
		</div>
	{/if}
	{#if session.user?.role === 'lecturer'}
		<LecturerAssignment {sectionId} assignment={shown} onchanged={showChanged} />
	{:else}
		<StudentAssignment {sectionId} assignment={shown} onrefused={reread} />
	{/if}
{/snippet}

<div class="flex flex-col items-start gap-4 px-4 py-3">
	<Button
		variant="link"
		class="px-0"
		href={resolve('/sections/[sectionId]/assignments', { sectionId })}
	>
		<ArrowLeftIcon aria-hidden="true" />
		{m.assignments_back()}
	</Button>
	{#if status === 'loading'}
		<p role="status" class="text-muted-foreground">{m.session_loading()}</p>
	{:else if status === 'missing'}
		<p class="text-muted-foreground">{m.assignments_missing()}</p>
	{:else if status === 'failed'}
		<div role="alert" class="flex flex-col items-start gap-3">
			<p>{m.assignments_load_failed()}</p>
			<Button variant="outline" onclick={() => load(sectionId, assignmentId)}>
				{m.action_retry()}
			</Button>
		</div>
	{:else if assignment}
		<div class="flex w-full min-w-0 flex-col gap-4">{@render content(assignment)}</div>
	{/if}
</div>
