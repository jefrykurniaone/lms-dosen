<script lang="ts">
	import { getContext } from 'svelte';
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import MaterialForm from '#lib/components/MaterialForm.svelte';
	import MaterialList from '#lib/components/MaterialList.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { MaterialView } from '#lib/server/materials.ts';

	const id = $props.id();
	const opened = getContext<{ readonly label: string }>('opened-section');
	const session = getSessionState();

	let materials = $state<MaterialView[]>([]);
	let status = $state<'loading' | 'ready' | 'failed'>('loading');

	const sectionId = $derived(String(page.params.sectionId));

	async function load(requested: string) {
		const isCurrent = () => page.params.sectionId === requested;
		try {
			const answer = await apiRequest<{ materials: MaterialView[] }>(
				`/api/sections/${requested}/materials`
			);
			if (!isCurrent()) return;
			materials = answer.materials;
			status = 'ready';
		} catch (error) {
			if (failureCode(error) === 'unauthenticated') session.user = null;
			if (isCurrent()) status = 'failed';
		}
	}

	function retry() {
		status = 'loading';
		void load(sectionId);
	}

	function reorder(requested: string, ordered: MaterialView[]) {
		if (page.params.sectionId === requested) materials = ordered;
	}

	$effect(() => {
		status = 'loading';
		void load(sectionId);
	});
</script>

<svelte:head>
	<title>{m.materials_title({ name: opened.label })}</title>
</svelte:head>

<section aria-labelledby={id}>
	<div class="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
		<h2 {id} tabindex="-1" class="font-semibold">{m.materials_heading()}</h2>
		{#if session.user?.role === 'lecturer'}
			<MaterialForm {sectionId} onsaved={() => load(sectionId)} />
		{/if}
	</div>
	{#if status === 'loading'}
		<p role="status" class="border-t px-4 py-6 text-muted-foreground">{m.session_loading()}</p>
	{:else if status === 'failed'}
		<div role="alert" class="flex flex-col items-start gap-3 border-t px-4 py-6">
			<p>{m.materials_failed()}</p>
			<Button variant="outline" onclick={retry}>{m.action_retry()}</Button>
		</div>
	{:else}
		<MaterialList
			{sectionId}
			{materials}
			isEditable={session.user?.role === 'lecturer'}
			headingId={id}
			onreordered={reorder}
			onchanged={() => load(sectionId)}
		/>
	{/if}
</section>
