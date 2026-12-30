<script lang="ts">
	import ZoomInIcon from '@lucide/svelte/icons/zoom-in';
	import ZoomOutIcon from '@lucide/svelte/icons/zoom-out';
	import type { PDFPageProxy } from 'pdfjs-dist';
	import { tick, type Snippet } from 'svelte';
	import PdfPage from '#lib/components/PdfPage.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';

	type Props = {
		pages: PDFPageProxy[];
		actions: Snippet;
		onfail: (error: unknown) => void;
	};

	let { pages, actions, onfail }: Readonly<Props> = $props();

	const ZOOM_PERCENTS = [50, 75, 100, 125, 150, 200, 300];
	const FIT_STEP = ZOOM_PERCENTS.indexOf(100);
	const LAST_STEP = ZOOM_PERCENTS.length - 1;
	const WHOLE_PERCENT = 100;

	let step = $state(FIT_STEP);
	let fitWidth = $state(0);
	let list = $state<HTMLElement>();

	const percent = $derived(ZOOM_PERCENTS[step] ?? WHOLE_PERCENT);
	const pageWidth = $derived(Math.floor((fitWidth * percent) / WHOLE_PERCENT));

	async function zoomTo(next: number) {
		if (!list || next < 0 || next > LAST_STEP) return;
		const before = list.getBoundingClientRect();
		const readRatio = -before.top / before.height;
		step = next;
		await tick();
		if (readRatio <= 0) return;
		const after = list.getBoundingClientRect();
		window.scrollBy(0, after.top + readRatio * after.height);
	}
</script>

<div
	role="group"
	aria-label={m.files_viewer_toolbar()}
	class="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-y bg-card px-4 py-2"
>
	<Button
		variant="outline"
		size="icon"
		class="aria-disabled:opacity-50"
		aria-label={m.files_zoom_out()}
		aria-disabled={step === 0}
		onclick={() => zoomTo(step - 1)}
	>
		<ZoomOutIcon aria-hidden="true" />
	</Button>
	<p role="status" class="min-w-12 text-center text-sm tabular-nums">
		<span class="sr-only">{m.files_zoom_level()}</span>
		{percent}%
	</p>
	<Button
		variant="outline"
		size="icon"
		class="aria-disabled:opacity-50"
		aria-label={m.files_zoom_in()}
		aria-disabled={step === LAST_STEP}
		onclick={() => zoomTo(step + 1)}
	>
		<ZoomInIcon aria-hidden="true" />
	</Button>
	<div class="ml-auto">
		{@render actions()}
	</div>
</div>

<div class="p-3">
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		role="region"
		aria-label={m.files_viewer_area()}
		tabindex="0"
		class="overflow-x-auto py-px [contain:inline-size] focus-visible:outline-2 focus-visible:outline-brand"
		bind:clientWidth={fitWidth}
	>
		<ol bind:this={list} class="flex w-max min-w-full flex-col items-center gap-4">
			{#each pages as page (page.pageNumber)}
				<PdfPage {page} total={pages.length} width={pageWidth} {onfail} />
			{/each}
		</ol>
	</div>
</div>
