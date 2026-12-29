<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
</script>

<svelte:head>
	<title>{m.home_title()}</title>
</svelte:head>

<div class="mx-auto w-full max-w-2xl px-4 py-10">
	<h1 class="text-3xl font-semibold tracking-tight">{m.home_heading()}</h1>
	<p class="mt-3 text-muted-foreground">{m.home_description()}</p>
</div>
