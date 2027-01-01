<script lang="ts">
	import DownloadIcon from '@lucide/svelte/icons/download';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { formatFileSize } from '#lib/file-size.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { FileView } from '#lib/server/file-store.ts';

	type Props = { sectionId: string; file: FileView };

	let { sectionId, file }: Readonly<Props> = $props();

	const viewerAddress = $derived.by(() => {
		const { assignmentId } = page.params;
		const query = assignmentId ? (`?assignment=${assignmentId}` as const) : '';
		return resolve(`/sections/[sectionId]/files/[fileId]${query}`, { sectionId, fileId: file.id });
	});
</script>

<div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
	<div class="min-w-0 flex-1 basis-40">
		<p class="wrap-anywhere">
			{#if file.format === 'pdf'}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
				<a
					href={viewerAddress}
					class="inline-block min-h-6 text-brand underline underline-offset-4"
				>
					{file.name}
				</a>
			{:else}
				{file.name}
			{/if}
		</p>
		<p class="text-muted-foreground">
			{m.files_details({
				format: file.format.toUpperCase(),
				size: formatFileSize(file.sizeBytes, getLocale())
			})}
		</p>
	</div>
	<Button
		variant="outline"
		href={resolve('/api/sections/[sectionId]/files/[fileId]', { sectionId, fileId: file.id })}
		download={file.name}
		aria-label={m.files_download_named({ name: file.name })}
	>
		<DownloadIcon aria-hidden="true" />
		{m.files_download()}
	</Button>
</div>
