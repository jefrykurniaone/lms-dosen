<script lang="ts">
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { getSessionState } from '#lib/auth-client.ts';
	import LecturerShell from '#lib/components/LecturerShell.svelte';
	import SectionForm from '#lib/components/SectionForm.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';

	const session = getSessionState();

	function openSection({ id }: SectionView) {
		void goto(resolve('/sections/[sectionId]', { sectionId: id }));
	}

	function termsOf(sections: SectionView[]): SectionView['term'][] {
		return [...new Map(sections.map(({ term }) => [term.id, term])).values()];
	}

	$effect(() => {
		if (!session.user) void goto(resolve('/login'), { replace: true });
	});
</script>

<svelte:head>
	<title>{m.home_title()}</title>
</svelte:head>

{#snippet createSection()}
	<SectionForm oncreated={openSection} />
{/snippet}

{#if session.user?.role === 'lecturer'}
	<LecturerShell heading={m.sections_heading()} actions={createSection}>
		{#snippet children(sections: SectionView[])}
			{#each termsOf(sections) as term (term.id)}
				<h2 class="px-4 pt-5 pb-2 text-sm text-muted-foreground">
					{m.term_label({
						parity: term.parity,
						startYear: term.startYear,
						endYear: term.startYear + 1
					})}
				</h2>
				<ul class="border-y">
					{#each sections.filter((section) => section.term.id === term.id) as section (section.id)}
						<li class="not-last:border-b">
							<a
								href={resolve('/sections/[sectionId]', { sectionId: section.id })}
								class="flex min-h-11 items-center gap-3 px-4 py-2 hover:bg-accent focus-visible:-outline-offset-2"
							>
								<span class="min-w-0 flex-1 wrap-anywhere">
									<span class="font-medium">{section.course.name}</span>
									<span class="ml-2 text-muted-foreground">
										{m.section_group({ program: section.program.name, name: section.name })}
									</span>
								</span>
								<ChevronRightIcon class="size-4 text-muted-foreground" aria-hidden="true" />
							</a>
						</li>
					{/each}
				</ul>
			{:else}
				<div class="flex max-w-prose flex-col items-start gap-3 px-4 py-6">
					<p class="font-medium">{m.sections_empty()}</p>
					<p class="text-muted-foreground">{m.sections_empty_hint()}</p>
					<a href={resolve('/catalog')} class="py-1 text-brand underline underline-offset-4">
						{m.section_open_catalog()}
					</a>
				</div>
			{/each}
		{/snippet}
	</LecturerShell>
{:else if session.user}
	<div class="mx-auto w-full max-w-2xl px-4 py-10">
		<h1 class="text-3xl font-semibold tracking-tight">{m.home_heading()}</h1>
		<p class="mt-3">{m.home_signed_in_as({ name: session.user.name })}</p>
		<p class="mt-3 text-muted-foreground">{m.home_description()}</p>
	</div>
{/if}
