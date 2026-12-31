<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';

	const id = $props.id();
</script>

<section aria-labelledby={id}>
	<h2 {id} class="px-4 py-3 font-semibold">{m.scores_heading()}</h2>
	<p class="border-t px-4 py-6 text-muted-foreground">{m.results_no_scheme()}</p>
</section>
