<script lang="ts">
	import { getContext } from 'svelte';
	import { page } from '$app/state';
	import { getSessionState } from '#lib/auth-client.ts';
	import LecturerScores from '#lib/components/LecturerScores.svelte';
	import StudentScores from '#lib/components/StudentScores.svelte';
	import { m } from '#lib/paraglide/messages.js';

	const opened = getContext<{ readonly label: string }>('opened-section');
	const session = getSessionState();

	const sectionId = $derived(String(page.params.sectionId));
</script>

<svelte:head>
	<title>{m.scores_title({ name: opened.label })}</title>
</svelte:head>

{#if session.user?.role === 'lecturer'}
	<LecturerScores {sectionId} />
{:else if session.user}
	<StudentScores />
{/if}
