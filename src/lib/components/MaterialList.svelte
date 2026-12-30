<script lang="ts">
	import FileLink from '#lib/components/FileLink.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { MaterialView } from '#lib/server/materials.ts';

	type Props = { sectionId: string; materials: MaterialView[] };

	let { sectionId, materials }: Readonly<Props> = $props();
</script>

{#if materials.length === 0}
	<p class="border-t px-4 py-6 text-muted-foreground">{m.materials_empty()}</p>
{:else}
	<ul class="border-t">
		{#each materials as material (material.id)}
			<li class="flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
				<h3 class="font-medium wrap-anywhere">{material.title}</h3>
				<FileLink {sectionId} file={material.file} />
			</li>
		{/each}
	</ul>
{/if}
