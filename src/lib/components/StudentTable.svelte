<script lang="ts" module>
	import type { ClassifiedRow } from '#lib/student-import/classify-rows.ts';

	export type StudentRow = {
		key: string | number;
		studentNumber: string;
		name: string;
		preview?: ClassifiedRow;
	};
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { RowProblem } from '#lib/student-import/classify-rows.ts';

	type Props = {
		caption: string;
		rows: StudentRow[];
		isPreview?: boolean;
		actions?: Snippet<[StudentRow['key'], string]>;
	};

	let { caption, rows, isPreview = false, actions }: Readonly<Props> = $props();

	const id = $props.id();
	const isDense = $derived(isPreview || actions !== undefined);
	const numberWidth = $derived(actions ? 'min-w-32 max-[390px]:min-w-26' : 'min-w-21');

	const HEADING = 'py-2 pr-3 font-medium first:pl-4';
	const CELL = 'py-2 pr-3 align-top wrap-anywhere first:pl-4';
	const COMPACT = 'max-[390px]:pr-1.5 max-[390px]:first:pl-2';
	const STATUSES: Record<Exclude<ClassifiedRow['status'], 'problem'>, () => string> = {
		new: m.import_status_new,
		has_account: m.import_status_has_account,
		enrolled: m.import_status_enrolled
	};
	const PROBLEMS: Record<RowProblem, () => string> = {
		number_missing: m.import_problem_number_missing,
		number_invalid: m.import_problem_number_invalid,
		number_duplicate: m.import_problem_number_duplicate,
		number_unavailable: m.import_problem_number_unavailable,
		name_missing: m.import_problem_name_missing,
		name_too_long: m.import_problem_name_too_long
	};

	const COUNTS: Record<ClassifiedRow['status'], (values: { count: number }) => string> = {
		new: m.import_count_new,
		has_account: m.import_count_has_account,
		enrolled: m.import_count_enrolled,
		problem: m.import_count_problem
	};
	const COUNT_ORDER = ['new', 'has_account', 'enrolled', 'problem'] as const;

	const counts = $derived(
		COUNT_ORDER.map((status) => ({
			status,
			count: rows.filter(({ preview }) => preview?.status === status).length
		})).filter(({ count }) => count > 0)
	);
	const headings = $derived([
		...(isPreview ? [m.import_row()] : []),
		m.student_number(),
		m.student_name(),
		...(isPreview ? [m.import_status()] : []),
		...(actions ? [m.student_actions()] : [])
	]);
</script>

{#snippet status(preview: ClassifiedRow)}
	{#if preview.problem}
		<span class="text-destructive">{PROBLEMS[preview.problem]()}</span>
	{:else if preview.status !== 'problem'}
		{STATUSES[preview.status]()}
	{/if}
	{#if preview.accountName}
		<span class="block text-muted-foreground">
			{m.import_account_name({ name: preview.accountName })}
		</span>
	{/if}
{/snippet}

{#if counts.length > 0}
	<ul class="flex flex-wrap gap-x-4 gap-y-1 px-4 pb-3">
		{#each counts as { status, count } (status)}
			<li class={{ 'text-destructive': status === 'problem' }}>{COUNTS[status]({ count })}</li>
		{/each}
	</ul>
{/if}
<table class={['w-full border-t text-left text-sm', isDense && 'max-[390px]:text-xs']}>
	<caption class="sr-only">{caption}</caption>
	<thead>
		<tr class="border-b text-muted-foreground">
			{#each headings as heading (heading)}
				<th scope="col" class={[HEADING, isDense && COMPACT]}>{heading}</th>
			{/each}
		</tr>
	</thead>
	<tbody>
		{#each rows as { key, studentNumber, name, preview } (key)}
			{const nameId = $derived(`${id}-${key}`)}
			<tr class="border-b">
				{#if preview}<td class={[CELL, COMPACT]}>{preview.rowNumber}</td>{/if}
				<td
					class={[
						CELL,
						numberWidth,
						'tabular-nums',
						isDense && COMPACT,
						preview && 'max-[390px]:min-w-16'
					]}
				>
					{studentNumber}
				</td>
				<td
					id={nameId}
					class={[CELL, 'min-w-24', isDense && COMPACT, preview && 'max-[390px]:min-w-17']}
				>
					<span class={preview && 'sm:block sm:w-max sm:max-w-72'}>{name}</span>
				</td>
				{#if preview}
					<td class={[CELL, COMPACT, 'max-[390px]:min-w-19']}>{@render status(preview)}</td>
				{/if}
				{#if actions}
					<td class="py-2 pr-3 align-top max-[390px]:pr-2">
						<div class="flex flex-col items-start gap-1 sm:flex-row">
							{@render actions(key, nameId)}
						</div>
					</td>
				{/if}
			</tr>
		{/each}
	</tbody>
</table>
