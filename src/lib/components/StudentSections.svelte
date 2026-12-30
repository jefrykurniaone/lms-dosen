<script lang="ts">
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { resolve } from '$app/paths';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';

	const session = getSessionState();

	let sections = $state<SectionView[]>([]);
	let status = $state<'loading' | 'ready' | 'failed'>('loading');

	const terms = $derived([...new Map(sections.map(({ term }) => [term.id, term])).values()]);

	async function load() {
		try {
			({ sections } = await apiRequest<{ sections: SectionView[] }>('/api/sections'));
			status = 'ready';
		} catch (error) {
			if (failureCode(error) === 'unauthenticated') session.user = null;
			status = 'failed';
		}
	}

	void load();
</script>

{#snippet row({ id: sectionId, course, program, name }: SectionView)}
	<li class="not-last:border-b">
		<a
			href={resolve('/sections/[sectionId]', { sectionId })}
			class="flex min-h-11 items-center gap-3 px-4 py-3 hover:bg-accent focus-visible:-outline-offset-2"
		>
			<span class="min-w-0 flex-1 wrap-anywhere">
				<span class="block font-medium">{course.name}</span>
				<span class="block text-sm text-muted-foreground">
					{m.section_group({ program: program.name, name })}
				</span>
			</span>
			<ChevronRightIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
		</a>
	</li>
{/snippet}

{#if status === 'loading'}
	<p role="status" class="px-4 text-muted-foreground">{m.session_loading()}</p>
{:else if status === 'failed'}
	<div role="alert" class="flex flex-col items-start gap-3 px-4">
		<p>{m.sections_failed()}</p>
		<Button variant="outline" onclick={load}>{m.action_retry()}</Button>
	</div>
{:else}
	{#each terms as term (term.id)}
		<section>
			<h2 class="px-4 pb-2 text-sm text-muted-foreground">
				{m.term_label({
					parity: term.parity,
					startYear: term.startYear,
					endYear: term.startYear + 1
				})}
			</h2>
			<ul class="border-y">
				{#each sections.filter((section) => section.term.id === term.id) as section (section.id)}
					{@render row(section)}
				{/each}
			</ul>
		</section>
	{:else}
		<div class="flex flex-col gap-2 px-4">
			<p class="font-medium">{m.sections_empty()}</p>
			<p class="text-muted-foreground">{m.student_sections_empty_hint()}</p>
		</div>
	{/each}
{/if}
