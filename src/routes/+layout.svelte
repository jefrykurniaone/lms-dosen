<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import LocaleToggle from '#lib/components/LocaleToggle.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import { Toaster } from '#lib/components/ui/sonner/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import '../app.css';

	let { children }: Readonly<{ children: Snippet }> = $props();

	document.documentElement.lang = getLocale();
</script>

<a
	href="#content"
	class="sr-only z-50 rounded-md bg-card px-4 py-2 text-brand focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
>
	{m.skip_to_content()}
</a>

<div class="flex min-h-dvh flex-col">
	<header class="border-b bg-card">
		<div class="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
			<a href={resolve('/')} class="rounded-md px-1 py-1 text-lg font-bold">{m.app_name()}</a>
			<div class="flex items-center gap-1">
				<LocaleToggle />
				<ThemeToggle />
			</div>
		</div>
	</header>

	<main id="content" tabindex="-1" class="flex flex-1 flex-col outline-none">
		{@render children()}
	</main>
</div>

<Toaster />
