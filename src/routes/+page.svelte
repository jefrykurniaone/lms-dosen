<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { getSessionState } from '#lib/auth-client.ts';
	import { m } from '#lib/paraglide/messages.js';

	const session = getSessionState();

	$effect(() => {
		if (!session.user) void goto(resolve('/login'), { replace: true });
	});
</script>

<svelte:head>
	<title>{m.home_title()}</title>
</svelte:head>

{#if session.user}
	<div class="mx-auto w-full max-w-2xl px-4 py-10">
		<h1 class="text-3xl font-semibold tracking-tight">{m.home_heading()}</h1>
		<p class="mt-3">{m.home_signed_in_as({ name: session.user.name })}</p>
		<p class="mt-3 text-muted-foreground">{m.home_description()}</p>
	</div>
{/if}
