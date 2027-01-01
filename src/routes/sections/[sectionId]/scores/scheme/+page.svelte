<script lang="ts">
	import { getContext } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getSessionState } from '#lib/auth-client.ts';
	import SchemeForm from '#lib/components/SchemeForm.svelte';
	import { m } from '#lib/paraglide/messages.js';

	const opened = getContext<{ readonly label: string }>('opened-section');
	const session = getSessionState();
	const id = $props.id();

	if (session.user?.role !== 'lecturer') {
		const sectionId = String(page.params.sectionId);
		void goto(resolve('/sections/[sectionId]', { sectionId }), { replace: true });
	}
</script>

<svelte:head>
	<title>{m.grading_title({ name: opened.label })}</title>
</svelte:head>

{#if session.user?.role === 'lecturer'}
	<section aria-labelledby={id}>
		<h2 {id} class="px-4 py-3 font-semibold">{m.grading_heading()}</h2>
		{#key page.params.sectionId}
			<SchemeForm sectionId={String(page.params.sectionId)} />
		{/key}
	</section>
{/if}
