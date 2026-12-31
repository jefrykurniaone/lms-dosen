<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import { tick } from 'svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { rubricTexts } from '#lib/scoring/rubric-texts.ts';
	import { MAXIMUM_SCHEME_NAME_LENGTH } from '#lib/scoring/scheme-rules.ts';

	type LetterRow = { key: number; name: string; minimum: string };
	type Leaf = 'name' | 'minimum';
	type Props = {
		id: string;
		rubric: string[];
		letters: LetterRow[];
		problems: Partial<Record<string, string>>;
		newKey: () => number;
	};

	let {
		id,
		rubric = $bindable(),
		letters = $bindable(),
		problems,
		newKey
	}: Readonly<Props> = $props();

	function problemId(slot: string): string | undefined {
		return problems[slot] ? `${id}-${slot}-problem` : undefined;
	}

	async function focus(target: string) {
		await tick();
		document.getElementById(target)?.focus();
	}

	async function add(position: number) {
		const key = newKey();
		letters.splice(position, 0, { key, name: '', minimum: '' });
		await focus(`${id}-letterGrades.${key}.name`);
	}

	async function remove(index: number) {
		letters.splice(index, 1);
		await focus(`${id}-add-letter`);
	}
</script>

{#snippet problem(slot: string)}
	{#if problems[slot]}
		<p id="{id}-{slot}-problem" class="text-sm text-destructive">{problems[slot]}</p>
	{/if}
{/snippet}

{#snippet field(row: LetterRow, leaf: Leaf, label: string)}
	{const slot = $derived(`letterGrades.${row.key}.${leaf}`)}
	<Label for="{id}-{slot}">{label}</Label>
	<Input
		id="{id}-{slot}"
		bind:value={row[leaf]}
		inputmode={leaf === 'minimum' ? 'decimal' : undefined}
		maxlength={leaf === 'name' ? MAXIMUM_SCHEME_NAME_LENGTH : undefined}
		autocomplete="off"
		aria-invalid={problems[slot] ? true : undefined}
		aria-describedby={problemId(slot)}
	/>
	{@render problem(slot)}
{/snippet}

<section aria-labelledby="{id}-rubric-heading" class="flex flex-col gap-3">
	<h3 id="{id}-rubric-heading" class="font-semibold">{m.grading_rubric_heading()}</h3>
	<ul class="flex flex-col gap-4">
		{#each rubricTexts(m) as grade, index (grade.name)}
			{const slot = $derived(`rubricMinimums.${index}`)}
			<li class="flex flex-col gap-2">
				<Label for="{id}-{slot}">{m.grading_rubric_minimum_label({ name: grade.name })}</Label>
				<Input
					id="{id}-{slot}"
					class="w-28 read-only:bg-muted"
					bind:value={rubric[index]}
					readonly={index === 0}
					inputmode="decimal"
					autocomplete="off"
					aria-invalid={problems[slot] ? true : undefined}
					aria-describedby={[`${id}-${slot}-criterion`, problemId(slot)].join(' ').trim()}
				/>
				<p id="{id}-{slot}-criterion" class="text-sm text-muted-foreground">{grade.criterion}</p>
				{@render problem(slot)}
			</li>
		{/each}
	</ul>
</section>

<section aria-labelledby="{id}-letters-heading" class="flex flex-col gap-3">
	<h3 id="{id}-letters-heading" class="font-semibold">{m.grading_letters_heading()}</h3>
	<ul class="flex flex-col gap-4">
		{#each letters as row, index (row.key)}
			{const number = $derived(index + 1)}
			{const name = $derived(row.name.trim() || m.grading_letter_fallback({ number }))}
			<li class="flex flex-wrap items-start gap-3 border-b pb-4">
				<div class="flex w-32 flex-col gap-2">
					{@render field(row, 'name', m.grading_letter_name_label({ number }))}
				</div>
				<div class="flex w-52 flex-col gap-2">
					{@render field(row, 'minimum', m.grading_letter_minimum_label({ number }))}
				</div>
				<div class="flex gap-1 sm:mt-5.5">
					<Button
						variant="ghost"
						size="icon"
						aria-label={m.grading_letter_add_below({ name })}
						onclick={() => add(index + 1)}
					>
						<PlusIcon />
					</Button>
					<Button
						variant="ghost"
						size="icon"
						aria-label={m.action_delete_item({ name })}
						onclick={() => remove(index)}
					>
						<TrashIcon />
					</Button>
				</div>
			</li>
		{/each}
	</ul>
	<Button
		id="{id}-add-letter"
		variant="outline"
		class="self-start"
		aria-describedby={problemId('letterGrades')}
		onclick={() => add(letters.length)}
	>
		<PlusIcon aria-hidden="true" />
		{m.grading_letter_add()}
	</Button>
	{@render problem('letterGrades')}
</section>
