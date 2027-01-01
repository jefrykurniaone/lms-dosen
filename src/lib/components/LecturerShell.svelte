<script lang="ts">
	import PanelLeftIcon from '@lucide/svelte/icons/panel-left';
	import { setContext, type Snippet } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import SectionSidebar from '#lib/components/SectionSidebar.svelte';
	import StorageWarning from '#lib/components/StorageWarning.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Sheet from '#lib/components/ui/sheet/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';

	type Props = {
		heading: string;
		actions?: Snippet;
		details?: Snippet;
		detailsLabel?: string;
		children: Snippet<[SectionView[]]>;
	};

	let { heading, actions, details, detailsLabel, children }: Readonly<Props> = $props();

	const session = getSessionState();

	let sections = $state<SectionView[]>([]);
	let status = $state<'loading' | 'ready' | 'failed'>('loading');
	let isNavOpen = $state(false);

	async function reload() {
		try {
			({ sections } = await apiRequest<{ sections: SectionView[] }>('/api/sections'));
			status = 'ready';
		} catch (error) {
			if (failureCode(error) === 'unauthenticated') session.user = null;
			if (status !== 'ready') status = 'failed';
		}
	}

	setContext('section-list', { reload });
	afterNavigate(() => {
		isNavOpen = false;
	});
	void reload();
</script>

<div class="grid flex-1 grid-cols-[minmax(0,1fr)] xl:grid-cols-[14.5rem_minmax(0,1fr)]">
	<div class="hidden xl:block">
		<SectionSidebar {sections} />
	</div>
	<div
		class={[
			'grid content-start lg:content-stretch',
			details && 'lg:grid-cols-[minmax(0,1fr)_19.75rem]'
		]}
	>
		<div class="flex flex-col bg-card md:m-2 md:rounded-lg md:border xl:ml-0">
			<div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5">
				<Sheet.Root bind:open={isNavOpen}>
					<Sheet.Trigger>
						{#snippet child({ props })}
							<Button {...props} variant="outline" class="xl:hidden">
								<PanelLeftIcon aria-hidden="true" />
								{m.nav_sections()}
							</Button>
						{/snippet}
					</Sheet.Trigger>
					<Sheet.Content side="left" class="bg-background" aria-describedby={undefined}>
						<Sheet.Header>
							<Sheet.Title>{m.nav_sections()}</Sheet.Title>
						</Sheet.Header>
						<SectionSidebar {sections} />
					</Sheet.Content>
				</Sheet.Root>
				<h1 class="min-w-0 flex-1 basis-40 text-lg font-semibold wrap-anywhere">{heading}</h1>
				{@render actions?.()}
			</div>
			<StorageWarning />
			{#if status === 'loading'}
				<p role="status" class="px-4 py-10 text-muted-foreground">{m.session_loading()}</p>
			{:else if status === 'failed'}
				<div role="alert" class="flex flex-col items-start gap-3 px-4 py-6">
					<p>{m.sections_failed()}</p>
					<Button variant="outline" onclick={reload}>{m.action_retry()}</Button>
				</div>
			{:else}
				{@render children(sections)}
			{/if}
		</div>
		{#if details}
			<aside aria-label={detailsLabel ?? m.section_details()} class="px-5 py-5 text-sm">
				{@render details()}
			</aside>
		{/if}
	</div>
</div>
