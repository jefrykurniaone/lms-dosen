<script lang="ts">
	import { getContext } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';

	const id = $props.id();
	const opened = getContext<{ readonly label: string }>('opened-section');
</script>

<svelte:head>
	<title>{m.materials_title({ name: opened.label })}</title>
</svelte:head>

<section aria-labelledby={id}>
	<h2 {id} class="px-4 py-3 font-semibold">{m.materials_heading()}</h2>
	<p class="border-t px-4 py-6 text-muted-foreground">{m.materials_empty()}</p>
</section>
