<script lang="ts">
	import { getContext } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getSessionState } from '#lib/auth-client.ts';
	import AssignmentForm from '#lib/components/AssignmentForm.svelte';
	import { m } from '#lib/paraglide/messages.js';

	const id = $props.id();
	const opened = getContext<{ readonly label: string }>('opened-section');
	const session = getSessionState();

	const sectionId = $derived(String(page.params.sectionId));

	if (session.user?.role !== 'lecturer') {
		const route = '/sections/[sectionId]/assignments';
		void goto(resolve(route, { sectionId: String(page.params.sectionId) }), { replace: true });
	}
</script>

<svelte:head>
	<title>{m.assignments_new_title({ name: opened.label })}</title>
</svelte:head>

{#if session.user?.role === 'lecturer'}
	<section aria-labelledby={id} class="flex max-w-xl flex-col gap-4 px-4 py-3">
		<h2 {id} class="font-semibold">{m.assignments_add()}</h2>
		{#key sectionId}
			<AssignmentForm {sectionId} />
		{/key}
	</section>
{/if}
