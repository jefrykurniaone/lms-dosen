<script lang="ts">
	import type { Snippet } from 'svelte';

	type Props = { heading: string; children: Snippet };

	let { heading, children }: Readonly<Props> = $props();
</script>

<div
	class="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 bg-card py-5 md:my-6 md:flex-none md:rounded-lg md:border"
>
	<h1 class="px-4 text-3xl font-semibold tracking-tight wrap-anywhere">{heading}</h1>
	{@render children()}
</div>
