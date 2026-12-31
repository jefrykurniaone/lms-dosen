<script lang="ts">
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import FileLink from '#lib/components/FileLink.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { SubmissionItem } from '#lib/server/submissions.ts';

	type Props = { sectionId: string; items: SubmissionItem[] };

	let { sectionId, items }: Readonly<Props> = $props();

	function identityOf(item: SubmissionItem): string {
		return 'file' in item ? item.file.id : item.url;
	}

	function keyOf(item: SubmissionItem, index: number): string {
		const identity = identityOf(item);
		const isRepeat = items.findIndex((other) => identityOf(other) === identity) < index;
		return isRepeat ? `${identity} ${index}` : identity;
	}
</script>

<ul class="flex w-full min-w-0 flex-col gap-3">
	{#each items as item, index (keyOf(item, index))}
		<li>
			{#if 'file' in item}
				<FileLink {sectionId} file={item.file} />
			{:else}
				<a
					href={item.url}
					target="_blank"
					rel="external noopener noreferrer"
					class="inline-block min-h-6 wrap-anywhere text-brand underline underline-offset-4"
				>
					{item.url}
					<ExternalLinkIcon aria-hidden="true" class="inline size-4" />
					<span class="sr-only">{m.submissions_new_tab()}</span>
				</a>
			{/if}
		</li>
	{/each}
</ul>
