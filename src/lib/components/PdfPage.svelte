<script lang="ts">
	import type { PDFPageProxy } from 'pdfjs-dist';
	import { m } from '#lib/paraglide/messages.js';
	import { writeText } from '#lib/pdf-document.ts';

	type Props = {
		page: PDFPageProxy;
		total: number;
		width: number;
		onfail: (error: unknown) => void;
	};

	let { page, total, width, onfail }: Readonly<Props> = $props();

	const NEAR_MARGIN = '100% 0px';
	const MAXIMUM_CANVAS_PIXELS = 8_388_608;

	let sheet = $state<HTMLElement>();
	let drawing = $state<HTMLElement>();
	let text = $state<HTMLElement>();
	let isNear = $state(false);
	let hasBeenNear = $state(false);

	const natural = $derived(page.getViewport({ scale: 1 }));
	const scale = $derived(width / natural.width);
	const height = $derived(natural.height * scale);

	function free(canvas: HTMLCanvasElement) {
		canvas.width = 0;
		canvas.height = 0;
	}

	function release(holder: HTMLElement) {
		holder.querySelectorAll('canvas').forEach(free);
		holder.replaceChildren();
	}

	function draw(holder: HTMLElement, atScale: number): () => void {
		const viewport = page.getViewport({ scale: atScale });
		const fitting = Math.sqrt(MAXIMUM_CANVAS_PIXELS / (viewport.width * viewport.height));
		const density = Math.min(window.devicePixelRatio, fitting);
		const canvas = document.createElement('canvas');
		canvas.width = Math.floor(viewport.width * density);
		canvas.height = Math.floor(viewport.height * density);
		const task = page.render({ canvas, viewport, transform: [density, 0, 0, density, 0, 0] });
		let isCancelled = false;

		const show = () => {
			if (isCancelled) return;
			release(holder);
			holder.appendChild(canvas);
		};
		const report = (error: unknown) => {
			if (!isCancelled) onfail(error);
		};
		void task.promise.then(show, report);

		return () => {
			isCancelled = true;
			task.cancel();
			if (!canvas.isConnected) free(canvas);
		};
	}

	$effect(() => {
		if (!sheet) return;
		const observer = new IntersectionObserver(
			(entries) => {
				isNear = entries.at(-1)?.isIntersecting ?? false;
				hasBeenNear ||= isNear;
			},
			{ rootMargin: NEAR_MARGIN }
		);
		observer.observe(sheet);
		return () => observer.disconnect();
	});

	$effect(() => {
		const holder = drawing;
		return () => holder && release(holder);
	});

	$effect(() => {
		if (!drawing || width <= 0) return;
		if (isNear) return draw(drawing, scale);
		release(drawing);
		page.cleanup();
	});

	$effect(() => {
		if (!hasBeenNear || !text) return;
		const controller = new AbortController();
		writeText(page, text, controller.signal).catch((error: unknown) => {
			if (!controller.signal.aborted) console.error(error);
		});
		return () => controller.abort();
	});
</script>

<li>
	<figure class="flex flex-col items-center gap-1">
		<div
			bind:this={sheet}
			class="sheet relative bg-white ring-1 ring-border"
			style:width="{width}px"
			style:height="{height}px"
			style:--total-scale-factor={scale * page.userUnit}
		>
			<div bind:this={drawing} class="drawing absolute inset-0" aria-hidden="true"></div>
			<div bind:this={text} class="textLayer"></div>
		</div>
		<figcaption class="text-sm text-muted-foreground">
			{m.files_page_of({ page: page.pageNumber, total })}
		</figcaption>
	</figure>
</li>

<style>
	.sheet {
		--scale-round-x: 1px;
		--scale-round-y: 1px;
	}

	.drawing :global(canvas) {
		width: 100%;
		height: 100%;
	}

	.textLayer {
		--min-font-size: 1;
		--text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
		--min-font-size-inv: calc(1 / var(--min-font-size));
		position: absolute;
		inset: 0;
		overflow: clip;
		color-scheme: only light;
		forced-color-adjust: none;
		text-align: initial;
		line-height: 1;
		letter-spacing: normal;
		word-spacing: normal;
		text-size-adjust: none;
		transform-origin: 0 0;
	}

	.textLayer :global(:is(span, br)) {
		position: absolute;
		color: transparent;
		white-space: pre;
		cursor: text;
		user-select: text;
		-webkit-user-select: text;
		transform-origin: 0% 0%;
	}

	.textLayer > :global(:not(.markedContent)),
	.textLayer :global(.markedContent span:not(.markedContent)) {
		--font-height: 0;
		--scale-x: 1;
		--rotate: 0deg;
		font-size: calc(var(--text-scale-factor) * var(--font-height));
		transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
	}

	.textLayer :global(.markedContent) {
		display: contents;
	}

	.textLayer :global(::selection) {
		background: color-mix(in srgb, AccentColor, transparent 50%);
		color: transparent;
	}

	.textLayer:global([data-main-rotation='90']) {
		transform: rotate(90deg) translateY(-100%);
	}

	.textLayer:global([data-main-rotation='180']) {
		transform: rotate(180deg) translate(-100%, -100%);
	}

	.textLayer:global([data-main-rotation='270']) {
		transform: rotate(270deg) translateX(-100%);
	}
</style>
