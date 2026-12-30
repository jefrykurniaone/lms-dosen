<script lang="ts">
	import DownloadIcon from '@lucide/svelte/icons/download';
	import type { PDFPageProxy } from 'pdfjs-dist';
	import { getContext, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getSessionState } from '#lib/auth-client.ts';
	import PdfViewer from '#lib/components/PdfViewer.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { fetchFile, openPages, problemOf, type PdfProblem } from '#lib/pdf-document.ts';

	type View =
		| { state: 'loading' }
		| { state: 'ready'; pages: PDFPageProxy[] }
		| { state: Exclude<PdfProblem, 'signed_out'> };

	const EXPLANATIONS = {
		not_pdf: () => m.files_viewer_not_pdf(),
		password: () => m.files_viewer_password(),
		damaged: () => m.files_viewer_damaged(),
		unsupported: () => m.files_viewer_unsupported(),
		failed: () => m.files_viewer_failed()
	};

	const opened = getContext<{ readonly label: string }>('opened-section');
	const session = getSessionState();

	let view = $state.raw<View>({ state: 'loading' });
	let fileName = $state<string | null>(null);
	let controller: AbortController | undefined;

	const sectionId = $derived(String(page.params.sectionId));
	const fileId = $derived(String(page.params.fileId));
	const address = $derived(
		resolve('/api/sections/[sectionId]/files/[fileId]', { sectionId, fileId })
	);
	const heading = $derived.by(() => {
		if (view.state === 'missing') return m.files_viewer_missing();
		return fileName ?? m.files_viewer_unnamed();
	});

	function fail(error: unknown) {
		console.error(error);
		const problem = problemOf(error);
		if (problem === 'signed_out') session.user = null;
		else view = { state: problem };
	}

	async function isStillShown(signal: AbortSignal) {
		await tick();
		return !signal.aborted;
	}

	async function load(path: string, signal: AbortSignal) {
		view = { state: 'loading' };
		fileName = null;
		if (!(await isStillShown(signal))) return;
		try {
			const { name, data } = await fetchFile(path, signal);
			fileName = name;
			if (!data) {
				view = { state: 'not_pdf' };
				return;
			}
			const pages = await openPages(data, signal);
			if (!signal.aborted) view = { state: 'ready', pages };
		} catch (error) {
			if (!signal.aborted) fail(error);
		}
	}

	function start(path: string) {
		controller?.abort();
		controller = new AbortController();
		void load(path, controller.signal);
	}

	$effect(() => {
		start(address);
		return () => controller?.abort();
	});
</script>

<svelte:head>
	<title>{m.files_viewer_title({ name: heading, section: opened.label })}</title>
</svelte:head>

{#snippet download()}
	<Button
		variant="outline"
		href={address}
		download={fileName ?? ''}
		aria-label={fileName ? m.files_download_named({ name: fileName }) : undefined}
	>
		<DownloadIcon aria-hidden="true" />
		{m.files_download()}
	</Button>
{/snippet}

<section>
	<h2 class="px-4 py-3 font-semibold wrap-anywhere">{heading}</h2>
	{#if view.state === 'ready'}
		<PdfViewer pages={view.pages} actions={download} onfail={fail} />
	{:else if view.state === 'loading'}
		<div class="flex flex-col items-start gap-3 border-t px-4 py-6">
			<p role="status" class="text-muted-foreground">{m.files_viewer_loading()}</p>
			{@render download()}
		</div>
	{:else if view.state !== 'missing'}
		<div role="alert" class="flex flex-col items-start gap-3 border-t px-4 py-6">
			<p>{EXPLANATIONS[view.state]()}</p>
			<div class="flex flex-wrap gap-2">
				{#if view.state === 'failed'}
					<Button variant="outline" onclick={() => start(address)}>{m.action_retry()}</Button>
				{/if}
				{@render download()}
			</div>
		</div>
	{/if}
</section>
