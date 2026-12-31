<script lang="ts">
	import { resolve } from '$app/paths';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { sectionId }: Readonly<{ sectionId: string }> = $props();

	const id = $props.id();
</script>

<section aria-labelledby={id}>
	<h2 {id} class="px-4 py-3 font-semibold">{m.scores_heading()}</h2>
	<div class="flex flex-col items-start gap-3 border-t px-4 py-6">
		<p class="text-muted-foreground">{m.scores_empty()}</p>
		<Button variant="outline" href={resolve('/sections/[sectionId]/scores/scheme', { sectionId })}>
			{m.scores_scheme_link()}
		</Button>
	</div>
</section>
