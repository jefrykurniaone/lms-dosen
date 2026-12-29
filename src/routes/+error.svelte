<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';

	const NOT_FOUND = 404;

	const isMissing = $derived(page.status === NOT_FOUND);
	const heading = $derived(isMissing ? m.error_not_found_heading() : m.error_unexpected_heading());
	const description = $derived(
		isMissing ? m.error_not_found_description() : m.error_unexpected_description()
	);
</script>

<svelte:head>
	<title>{m.error_title({ heading })}</title>
</svelte:head>

<div class="mx-auto w-full max-w-2xl px-4 py-10">
	<h1 class="text-3xl font-semibold tracking-tight">{heading}</h1>
	<p class="mt-3 text-muted-foreground">{description}</p>
	<a href={resolve('/')} class="mt-6 inline-block py-1 text-brand underline underline-offset-4">
		{m.error_back_home()}
	</a>
</div>
