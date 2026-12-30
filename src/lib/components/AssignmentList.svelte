<script lang="ts">
	import { resolve } from '$app/paths';
	import AssignmentFacts from '#lib/components/AssignmentFacts.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { AssignmentSummary } from '#lib/server/assignments.ts';

	type Props = { sectionId: string; assignments: AssignmentSummary[] };

	let { sectionId, assignments }: Readonly<Props> = $props();
</script>

{#if assignments.length === 0}
	<p class="border-t px-4 py-6 text-muted-foreground">{m.assignments_empty()}</p>
{:else}
	<ul class="border-t">
		{#each assignments as assignment (assignment.id)}
			<li class="flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
				<h3 class="font-medium wrap-anywhere">
					<a
						href={resolve('/sections/[sectionId]/assignments/[assignmentId]', {
							sectionId,
							assignmentId: assignment.id
						})}
						class="inline-flex min-h-6 items-center rounded-sm text-brand underline-offset-4 hover:underline"
					>
						{assignment.title}
					</a>
				</h3>
				<AssignmentFacts {assignment} />
			</li>
		{/each}
	</ul>
{/if}
