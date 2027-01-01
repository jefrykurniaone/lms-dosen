<script lang="ts">
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import { getContext } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import PdfFile from '#lib/components/PdfFile.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentSummary } from '#lib/server/assignments.ts';

	type Opened = {
		readonly label: string;
		lastRead: { assignmentId: string; address: string } | null;
	};

	const opened = getContext<Opened>('opened-section');

	let fileName = $state<string | null>(null);
	let isMissing = $state(false);
	let knownId = $state<string | null>(null);

	const sectionId = $derived(String(page.params.sectionId));
	const fileId = $derived(String(page.params.fileId));
	const assignmentId = $derived(page.url.searchParams.get('assignment'));
	const address = $derived(
		resolve('/api/sections/[sectionId]/files/[fileId]', { sectionId, fileId })
	);
	const heading = $derived.by(() => {
		if (isMissing) return m.files_viewer_missing();
		return fileName ?? m.files_viewer_unnamed();
	});
	const backAddress = $derived.by(() => {
		if (assignmentId === null) return resolve('/sections/[sectionId]', { sectionId });
		if (assignmentId !== knownId) {
			return resolve('/sections/[sectionId]/assignments', { sectionId });
		}
		const read = opened.lastRead;
		if (read?.assignmentId === assignmentId) return read.address;
		return resolve('/sections/[sectionId]/assignments/[assignmentId]', { sectionId, assignmentId });
	});

	async function verify(section: string, requested: string) {
		try {
			const path = `/api/sections/${section}/assignments`;
			const { assignments } = await apiRequest<{ assignments: AssignmentSummary[] }>(path);
			if (assignments.some(({ id }) => id === requested)) knownId = requested;
		} catch (error) {
			console.error(error);
		}
	}

	$effect(() => {
		if (assignmentId !== null) void verify(sectionId, assignmentId);
	});
</script>

<svelte:head>
	<title>{m.files_viewer_title({ name: heading, section: opened.label })}</title>
</svelte:head>

<section>
	<div class="px-4 pt-2">
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
		<Button variant="link" class="px-0" href={backAddress}>
			<ArrowLeftIcon aria-hidden="true" />
			{assignmentId === null ? m.files_viewer_back_materials() : m.files_viewer_back_assignment()}
		</Button>
	</div>
	<h2 class="px-4 pb-3 font-semibold wrap-anywhere">{heading}</h2>
	<PdfFile {address} bind:fileName bind:isMissing />
</section>
