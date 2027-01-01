<script lang="ts">
	import { getContext, tick, untrack, type Snippet } from 'svelte';
	import ScoreColumnList from '#lib/components/ScoreColumnList.svelte';
	import ScoreColumnMenu from '#lib/components/ScoreColumnMenu.svelte';
	import ScoreDetailPanel from '#lib/components/ScoreDetailPanel.svelte';
	import ScoreRow from '#lib/components/ScoreRow.svelte';
	import ScoreToolbar from '#lib/components/ScoreToolbar.svelte';
	import * as Tabs from '#lib/components/ui/tabs/index.ts';
	import { IsMobile } from '#lib/hooks/is-mobile.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type {
		QueuedScore,
		QueuedScores,
		ScoreControls,
		ScoreQueue
	} from '#lib/scoring/score-queue.ts';
	import {
		activeStudentsOf,
		averageOf,
		classValuesOf,
		columnsOf,
		summariesOf,
		type AssessmentColumn,
		type CellPosition,
		type ScoreSheet
	} from '#lib/scoring/score-sheet.ts';
	import { formatHundredths, type ParsedHundredths } from '#lib/scoring/score-text.ts';

	type Props = {
		sectionId: string;
		sheet: ScoreSheet;
		queue: ScoreQueue;
		queued: QueuedScores;
		outcome: QueuedScore | null;
		ondraft: (inputId: string, isDraft: boolean) => void;
		onedit: (assessment: AssessmentColumn, returnTo: string) => void;
		onreload: () => Promise<boolean>;
	};
	type Detail = { studentId: string; assessmentId: string | null };

	let { sectionId, sheet, queue, queued, outcome, ondraft, onedit, onreload }: Readonly<Props> =
		$props();

	const id = $props.id();
	const ALL = 'all';
	const NAME_WIDTH = '15rem';
	const HEADING = 'border-b px-3 py-1.5 font-medium';
	const CORNER = 'sticky left-0 z-10 bg-card pl-4 text-left';
	const AVERAGE = 'border-t px-3 py-2 text-right font-medium tabular-nums';
	const phone = new IsMobile();
	const opened = getContext<{ panel: { label: string; content: Snippet } | null }>(
		'opened-section'
	);

	let chosenTab = $state(ALL);
	let chosenId = $state('');
	let search = $state('');
	let shouldShowRemoved = $state(false);
	let detail = $state.raw<Detail | null>(null);
	let typed = $state.raw<ParsedHundredths | null>(null);
	let returnTo = $state<string | null>(null);
	let headerHeight = $state(0);
	let footerHeight = $state(0);

	const allColumns = $derived(columnsOf(sheet));
	const componentIndex = $derived(sheet.scheme.components.findIndex(({ id }) => id === chosenTab));
	const component = $derived(sheet.scheme.components[componentIndex]);
	const groups = $derived(
		(component ? [component] : sheet.scheme.components).filter(
			({ assessments }) => assessments.length > 0
		)
	);
	const columns = $derived(
		allColumns.filter(({ componentId }) => groups.some(({ id }) => id === componentId))
	);
	const assessment = $derived(allColumns.find(({ id }) => id === chosenId) ?? allColumns[0]);
	const activeStudents = $derived(activeStudentsOf(sheet));
	const listed = $derived(shouldShowRemoved ? sheet.students : activeStudents);
	const students = $derived(listed.filter(isFound));
	const summaries = $derived(summariesOf(sheet));
	const classSummaries = $derived(activeStudents.flatMap(({ id }) => summaries.get(id) ?? []));

	const student = $derived(sheet.students.find((other) => other.id === detail?.studentId));
	const hasDetail = $derived(student !== undefined);
	const controls = $derived<ScoreControls>({
		sectionId,
		queue,
		reload: onreload,
		edit: onedit,
		inputId,
		focusCell,
		move,
		activate,
		type,
		openDetail,
		closeDetail
	});

	function isFound({ name, studentNumber }: { name: string; studentNumber: string }): boolean {
		const wanted = search.trim().toLowerCase();
		return name.toLowerCase().includes(wanted) || studentNumber.includes(wanted);
	}

	function averageText(values: (number | null)[]): string {
		const average = averageOf(values);
		return average === null ? '–' : formatHundredths(average, getLocale());
	}

	function inputId({ assessmentId, studentId }: CellPosition): string {
		return `${id}-${assessmentId}-${studentId}`;
	}

	async function focusCell(position: CellPosition) {
		if (!document.getElementById(inputId(position))) {
			chosenTab = ALL;
			search = '';
			chosenId = position.assessmentId;
			await tick();
		}
		document.getElementById(inputId(position))?.focus();
	}

	function move({ assessmentId, studentId }: CellPosition, step: 1 | -1) {
		const editable = students.filter(({ status }) => status === 'active');
		const next = editable[editable.findIndex((other) => other.id === studentId) + step];
		if (next) document.getElementById(inputId({ assessmentId, studentId: next.id }))?.focus();
	}

	function activate({ studentId, assessmentId }: CellPosition) {
		detail = { studentId, assessmentId };
		typed = null;
	}

	function type(position: CellPosition, draft: ParsedHundredths | null) {
		ondraft(inputId(position), draft !== null);
		typed = draft;
	}

	function openDetail(studentId: string, buttonId: string) {
		detail = { studentId, assessmentId: detail?.assessmentId ?? null };
		typed = null;
		returnTo = buttonId;
	}

	function closeDetail() {
		if (returnTo) document.getElementById(returnTo)?.focus();
		returnTo = null;
	}

	let wasPhone = phone.current;
	$effect.pre(() => {
		if (phone.current === wasPhone) return;
		wasPhone = phone.current;
		const focused = document.activeElement;
		if (focused instanceof HTMLInputElement) untrack(() => focused.blur());
	});

	$effect(() => {
		if (!hasDetail) return;
		opened.panel = { label: m.scores_detail_label(), content: panel };
		return () => {
			if (opened.panel?.content === panel) opened.panel = null;
		};
	});
</script>

{#snippet panel()}
	{#if student && detail}
		<ScoreDetailPanel
			{sheet}
			{queued}
			{student}
			assessmentId={detail.assessmentId}
			draft={typed}
			isOpen={returnTo !== null}
			{controls}
		/>
	{/if}
{/snippet}

{#snippet table()}
	<div
		class="max-h-[80dvh] overflow-auto border-t contain-inline-size"
		style:scroll-padding="{headerHeight}px 1rem {footerHeight}px {NAME_WIDTH}"
	>
		<table class="w-full border-separate border-spacing-0 text-sm">
			<caption class="sr-only">{m.scores_table_caption()}</caption>
			<thead bind:offsetHeight={headerHeight} class="sticky top-0 z-20 bg-card">
				<tr>
					<th scope="col" rowspan="2" class={[HEADING, CORNER, 'align-bottom']}>
						{m.scores_student_heading()}
					</th>
					{#each groups as { id, name, weight, assessments } (id)}
						<th
							scope="colgroup"
							colspan={assessments.length}
							class="border-b border-l px-3 py-1.5 text-left font-medium wrap-anywhere"
						>
							{m.scores_component_heading({ name, weight: formatHundredths(weight, getLocale()) })}
						</th>
					{/each}
					{#if componentIndex >= 0}
						<th scope="col" rowspan="2" class={[HEADING, 'min-w-24 text-right align-bottom']}>
							{m.scores_component_score({
								name: sheet.scheme.components[componentIndex]?.name ?? ''
							})}
						</th>
					{/if}
					<th scope="col" rowspan="2" class={[HEADING, 'min-w-24 text-right align-bottom']}>
						{m.scores_final_score()}
					</th>
					<th scope="col" rowspan="2" class={[HEADING, 'w-full text-left align-bottom']}>
						{m.scores_letter_grade()}
					</th>
				</tr>
				<tr>
					{#each columns as column (column.id)}
						<th
							scope="col"
							class="min-w-32 border-b px-3 py-1.5 text-right align-bottom font-medium"
						>
							<span class="block wrap-anywhere">{column.name}</span>
							<ScoreColumnMenu {sheet} assessment={column} {controls} />
						</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each students as student (student.id)}
					<ScoreRow
						{sheet}
						{queued}
						{student}
						{columns}
						{componentIndex}
						summary={summaries.get(student.id)}
						{controls}
					/>
				{/each}
			</tbody>
			<tfoot bind:offsetHeight={footerHeight} class="sticky bottom-0 z-20 bg-card">
				<tr>
					<th scope="row" class={['border-t py-2 font-medium', CORNER]}>{m.scores_average()}</th>
					{#each columns as { id, hasRubric } (id)}
						<td class={AVERAGE}>
							<span class={['block pr-2', hasRubric && 'mr-22']}>
								{averageText(classValuesOf(sheet, id))}
							</span>
						</td>
					{/each}
					{#if componentIndex >= 0}
						<td class={AVERAGE}>
							{averageText(
								classSummaries.map(({ componentScores }) => componentScores[componentIndex] ?? null)
							)}
						</td>
					{/if}
					<td class={AVERAGE}>{averageText(classSummaries.map(({ finalScore }) => finalScore))}</td>
					<td class="border-t"></td>
				</tr>
			</tfoot>
		</table>
	</div>
{/snippet}

<Tabs.Root bind:value={() => component?.id ?? ALL, (next) => (chosenTab = next)} class="gap-0">
	<ScoreToolbar
		{sheet}
		{queued}
		{controls}
		{outcome}
		allTab={phone.current ? null : ALL}
		bind:search
		bind:shouldShowRemoved
		shownCount={students.length}
		totalCount={listed.length}
	/>
	{#if phone.current && assessment}
		<ScoreColumnList
			{sheet}
			{queued}
			{students}
			{assessment}
			{controls}
			onchoose={(assessmentId: string) => (chosenId = assessmentId)}
		/>
	{:else if !phone.current}
		<Tabs.Content value={component?.id ?? ALL} tabindex={-1}>
			{#if columns.length > 0}
				{@render table()}
			{:else}
				<p class="border-t px-4 py-4 text-muted-foreground">{m.assessments_none()}</p>
			{/if}
		</Tabs.Content>
	{/if}
	{#if students.length === 0}
		<p class="border-t px-4 py-4 text-muted-foreground">{m.scores_no_match()}</p>
	{/if}
</Tabs.Root>
