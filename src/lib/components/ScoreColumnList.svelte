<script lang="ts">
	import ScoreColumnMenu from '#lib/components/ScoreColumnMenu.svelte';
	import ScoreRow from '#lib/components/ScoreRow.svelte';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { QueuedScores, ScoreControls } from '#lib/scoring/score-queue.ts';
	import {
		averageOf,
		classValuesOf,
		type AssessmentColumn,
		type ScoreSheet
	} from '#lib/scoring/score-sheet.ts';
	import { formatHundredths } from '#lib/scoring/score-text.ts';
	import type { ScoredStudent } from '#lib/server/section-scores.ts';

	type Props = {
		sheet: ScoreSheet;
		queued: QueuedScores;
		students: ScoredStudent[];
		assessment: AssessmentColumn;
		controls: ScoreControls;
		onchoose: (assessmentId: string) => void;
	};

	let { sheet, queued, students, assessment, controls, onchoose }: Readonly<Props> = $props();

	const id = $props.id();

	const average = $derived(averageOf(classValuesOf(sheet, assessment.id)));
</script>

<div class="flex flex-col gap-2 border-t px-4 py-3">
	<Label for="{id}-assessment">{m.scores_assessment_label()}</Label>
	<select
		id="{id}-assessment"
		bind:value={() => assessment.id, onchoose}
		class="h-9 w-full min-w-0 rounded-md border border-input bg-popover px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
	>
		{#each sheet.scheme.components as component (component.id)}
			{#if component.assessments.length > 0}
				<optgroup label={component.name}>
					{#each component.assessments as option (option.id)}
						<option value={option.id}>{option.name}</option>
					{/each}
				</optgroup>
			{/if}
		{/each}
	</select>
	<div class="flex flex-wrap items-center justify-between gap-2">
		<p class="text-muted-foreground">
			{m.scores_average()}:
			<span class="tabular-nums">
				{average === null ? '–' : formatHundredths(average, getLocale())}
			</span>
		</p>
		<ScoreColumnMenu {sheet} {assessment} {controls} />
	</div>
</div>
<ul class="border-t">
	{#each students as student (student.id)}
		<ScoreRow {sheet} {queued} {student} columns={[assessment]} {controls} />
	{/each}
</ul>
