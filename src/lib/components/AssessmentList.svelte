<script lang="ts">
	import PencilIcon from '@lucide/svelte/icons/pencil';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { formatHundredths } from '#lib/scoring/score-text.ts';
	import type { SchemeAssessment, SchemeComponent } from '#lib/server/grading-schemes.ts';

	type Props = {
		components: SchemeComponent[];
		onedit: (assessment: SchemeAssessment & { componentId: string }, returnId: string) => void;
	};

	let { components, onedit }: Readonly<Props> = $props();

	const id = $props.id();
</script>

{#snippet entry(assessment: SchemeAssessment, componentId: string)}
	<li class="flex items-center gap-3 py-1">
		<span class="min-w-0 flex-1 wrap-anywhere">{assessment.name}</span>
		<span class="text-muted-foreground">
			{assessment.publishedAt ? m.assessments_published() : m.assessments_draft()}
		</span>
		<Button
			id="{id}-{assessment.id}"
			variant="outline"
			size="icon-sm"
			aria-label={m.action_edit_item({ name: assessment.name })}
			onclick={() => onedit({ ...assessment, componentId }, `${id}-${assessment.id}`)}
		>
			<PencilIcon aria-hidden="true" />
		</Button>
	</li>
{/snippet}

{#each components as component (component.id)}
	<div class="border-t px-4 py-3">
		<h3 class="font-medium wrap-anywhere">
			{component.name}
			<span class="font-normal text-muted-foreground">
				{m.assessments_weight({ weight: formatHundredths(component.weight, getLocale()) })}
			</span>
		</h3>
		{#if component.assessments.length === 0}
			<p class="mt-1 text-muted-foreground">{m.assessments_none()}</p>
		{:else}
			<ul class="mt-1">
				{#each component.assessments as assessment (assessment.id)}
					{@render entry(assessment, component.id)}
				{/each}
			</ul>
		{/if}
	</div>
{/each}
