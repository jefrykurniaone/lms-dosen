<script lang="ts">
	import { getContext } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import AssignmentForm from '#lib/components/AssignmentForm.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentView } from '#lib/server/assignments.ts';

	const id = $props.id();
	const opened = getContext<{ readonly label: string }>('opened-section');
	const session = getSessionState();

	let assignment = $state<AssignmentView | null>(null);
	let status = $state<'loading' | 'ready' | 'missing' | 'failed'>('loading');

	const sectionId = $derived(String(page.params.sectionId));
	const assignmentId = $derived(String(page.params.assignmentId));

	async function load(section: string, requested: string) {
		const isCurrent = () =>
			page.params.sectionId === section && page.params.assignmentId === requested;
		status = 'loading';
		assignment = null;
		try {
			const path = `/api/sections/${section}/assignments/${requested}`;
			const answer = await apiRequest<{ assignment: AssignmentView }>(path);
			if (!isCurrent()) return;
			assignment = answer.assignment;
			status = 'ready';
		} catch (error) {
			const code = failureCode(error);
			if (code === 'unauthenticated') session.user = null;
			if (isCurrent()) status = code === 'assignment_not_found' ? 'missing' : 'failed';
		}
	}

	if (session.user?.role !== 'lecturer') {
		const route = '/sections/[sectionId]/assignments/[assignmentId]';
		const params = {
			sectionId: String(page.params.sectionId),
			assignmentId: String(page.params.assignmentId)
		};
		void goto(resolve(route, params), { replace: true });
	}

	$effect(() => {
		if (session.user?.role === 'lecturer') void load(sectionId, assignmentId);
	});
</script>

<svelte:head>
	<title>{m.assignments_edit_title({ name: opened.label })}</title>
</svelte:head>

{#if session.user?.role === 'lecturer'}
	<section aria-labelledby={id} class="flex max-w-xl flex-col gap-4 px-4 py-3">
		<h2 {id} class="font-semibold">{m.assignments_edit()}</h2>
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
			{#key assignment.id}
				<AssignmentForm {sectionId} {assignment} />
			{/key}
		{/if}
	</section>
{/if}
