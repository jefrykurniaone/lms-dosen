<script lang="ts">
	import BookIcon from '@lucide/svelte/icons/book';
	import LayoutListIcon from '@lucide/svelte/icons/layout-list';
	import LibraryIcon from '@lucide/svelte/icons/library';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';

	let { sections }: Readonly<{ sections: SectionView[] }> = $props();

	const id = $props.id();
	const LINK =
		'flex min-h-8 items-center gap-2.5 rounded-md px-2.5 py-1.5 hover:bg-muted aria-[current=page]:bg-card aria-[current=page]:font-semibold aria-[current=page]:ring-1 aria-[current=page]:ring-border [&_svg]:size-4 [&_svg]:shrink-0';

	const terms = $derived([...new Map(sections.map(({ term }) => [term.id, term])).values()]);

	function currentAt(isCurrent: boolean): 'page' | undefined {
		return isCurrent ? 'page' : undefined;
	}
</script>

<nav aria-label={m.nav_sections()} class="flex flex-col gap-0.5 p-2.5 text-sm">
	<a href={resolve('/')} class={LINK} aria-current={currentAt(page.route.id === '/')}>
		<LayoutListIcon aria-hidden="true" />
		{m.sections_heading()}
	</a>
	<a href={resolve('/catalog')} class={LINK} aria-current={currentAt(page.route.id === '/catalog')}>
		<LibraryIcon aria-hidden="true" />
		{m.nav_catalog()}
	</a>
	{#each terms as term (term.id)}
		<p id="{id}-{term.id}" class="px-2.5 pt-4 pb-1.5 text-[0.8125rem] text-muted-foreground">
			{m.term_label({
				parity: term.parity,
				startYear: term.startYear,
				endYear: term.startYear + 1
			})}
		</p>
		<ul aria-labelledby="{id}-{term.id}" class="flex flex-col gap-0.5">
			{#each sections.filter((section) => section.term.id === term.id) as section (section.id)}
				<li>
					<a
						href={resolve('/sections/[sectionId]', { sectionId: section.id })}
						class={LINK}
						aria-current={currentAt(page.params.sectionId === section.id)}
					>
						<BookIcon aria-hidden="true" />
						<span class="min-w-0 wrap-anywhere">
							{m.section_label({
								course: section.course.name,
								program: section.program.name,
								name: section.name
							})}
						</span>
					</a>
				</li>
			{/each}
		</ul>
	{/each}
</nav>
