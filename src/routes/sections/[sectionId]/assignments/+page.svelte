<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { getContext } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import AssignmentList from '#lib/components/AssignmentList.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentSummary } from '#lib/server/assignments.ts';

	const id = $props.id();
	const opened = getContext<{ readonly label: string }>('opened-section');
	const session = getSessionState();

	let assignments = $state<AssignmentSummary[]>([]);
	let status = $state<'loading' | 'ready' | 'failed'>('loading');

	const sectionId = $derived(String(page.params.sectionId));

	async function load(requested: string) {
		const isCurrent = () => page.params.sectionId === requested;
		status = 'loading';
		try {
			const answer = await apiRequest<{ assignments: AssignmentSummary[] }>(
				`/api/sections/${requested}/assignments`
			);
			if (!isCurrent()) return;
			assignments = answer.assignments;
			status = 'ready';
		} catch (error) {
			if (failureCode(error) === 'unauthenticated') session.user = null;
			if (isCurrent()) status = 'failed';
		}
	}

	$effect(() => {
		void load(sectionId);
	});
</script>

<svelte:head>
	<title>{m.assignments_title({ name: opened.label })}</title>
</svelte:head>

<section aria-labelledby={id}>
	<div class="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
		<h2 {id} class="font-semibold">{m.assignments_heading()}</h2>
		{#if session.user?.role === 'lecturer'}
			<Button href={resolve('/sections/[sectionId]/assignments/new', { sectionId })}>
				<PlusIcon aria-hidden="true" />
				{m.assignments_add()}
			</Button>
		{/if}
	</div>
	{#if status === 'loading'}
		<p role="status" class="border-t px-4 py-6 text-muted-foreground">{m.session_loading()}</p>
	{:else if status === 'failed'}
		<div role="alert" class="flex flex-col items-start gap-3 border-t px-4 py-6">
			<p>{m.assignments_failed()}</p>
			<Button variant="outline" onclick={() => load(sectionId)}>{m.action_retry()}</Button>
		</div>
	{:else}
		<AssignmentList {sectionId} {assignments} />
	{/if}
</section>
