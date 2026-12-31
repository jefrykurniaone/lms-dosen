<script lang="ts">
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { page } from '$app/state';
	import { apiRequest, ApiRequestError } from '#lib/api-client.ts';
	import { BYTES_PER_GB } from '#lib/file-rules.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';

	type Storage = { usedBytes: number; warningBytes: number; limitBytes: number };

	const TENTHS_PER_GB = 10;
	const BYTES_PER_TENTH = BYTES_PER_GB / TENTHS_PER_GB;

	const gigabytes = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 1 });

	function inGigabytes(bytes: number): string {
		return gigabytes.format(Math.floor(bytes / BYTES_PER_TENTH) / TENTHS_PER_GB);
	}

	async function readStorage(): Promise<Storage | null> {
		try {
			const { storage } = await apiRequest<{ storage: Storage }>('/api/storage-limits');
			return storage;
		} catch (error) {
			const code = error instanceof ApiRequestError ? error.code : String(error);
			console.error(`Reading the storage limits failed: ${code}`, error);
			return null;
		}
	}
</script>

<div role="status">
	{#key page.url.pathname}
		{#await readStorage() then storage}
			{#if storage && storage.usedBytes >= storage.warningBytes}
				<div class="mx-4 my-4 flex items-start gap-3 rounded-md border border-destructive p-3">
					<TriangleAlertIcon class="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
					<div class="min-w-0 wrap-anywhere">
						<p class="font-semibold text-destructive">{m.storage_warning_title()}</p>
						<p>
							{m.storage_warning_usage({
								used: inGigabytes(storage.usedBytes),
								limit: inGigabytes(storage.limitBytes)
							})}
						</p>
						<p>{m.storage_warning_advice()}</p>
					</div>
				</div>
			{/if}
		{/await}
	{/key}
</div>
