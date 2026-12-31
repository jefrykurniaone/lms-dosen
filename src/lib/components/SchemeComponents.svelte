<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import { tick } from 'svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { formatHundredths, parseHundredths } from '#lib/scoring/score-text.ts';
	import { FULL_WEIGHT, MAXIMUM_SCHEME_NAME_LENGTH } from '#lib/scoring/scheme-rules.ts';

	type ComponentRow = { key: number; id: string | null; name: string; weight: string };
	type Leaf = 'name' | 'weight';
	type Props = {
		id: string;
		rows: ComponentRow[];
		problems: Partial<Record<string, string>>;
		newKey: () => number;
	};

	let { id, rows = $bindable(), problems, newKey }: Readonly<Props> = $props();

	const total = $derived(rows.reduce((sum, { weight }) => sum + hundredthsOf(weight), 0));
	const totalProblem = $derived(total === FULL_WEIGHT ? '' : (problems.components ?? ''));

	function hundredthsOf(text: string): number {
		const parsed = parseHundredths(text);
		return 'value' in parsed ? (parsed.value ?? 0) : 0;
	}

	function totalText(): string {
		const locale = getLocale();
		const shown = {
			total: formatHundredths(total, locale),
			difference: formatHundredths(Math.abs(FULL_WEIGHT - total), locale)
		};
		if (total === FULL_WEIGHT) return m.grading_total_full(shown);
		return total < FULL_WEIGHT ? m.grading_total_short(shown) : m.grading_total_over(shown);
	}

	function describedBy(slot: string, leaf: Leaf): string | undefined {
		const own = problems[slot] ? `${id}-${slot}-problem` : '';
		const shared = leaf === 'weight' && totalProblem ? `${id}-components-problem` : '';
		return `${own} ${shared}`.trim() || undefined;
	}

	async function focus(target: string) {
		await tick();
		document.getElementById(target)?.focus();
	}

	async function add() {
		const key = newKey();
		rows.push({ key, id: null, name: '', weight: '' });
		await focus(`${id}-components.${key}.name`);
	}

	async function remove(index: number) {
		rows.splice(index, 1);
		await focus(`${id}-add-component`);
	}
</script>

{#snippet field(row: ComponentRow, leaf: Leaf, label: string)}
	{const slot = $derived(`components.${row.key}.${leaf}`)}
	<Label for="{id}-{slot}">{label}</Label>
	<Input
		id="{id}-{slot}"
		bind:value={row[leaf]}
		inputmode={leaf === 'weight' ? 'decimal' : undefined}
		maxlength={leaf === 'name' ? MAXIMUM_SCHEME_NAME_LENGTH : undefined}
		autocomplete="off"
		aria-invalid={describedBy(slot, leaf) ? true : undefined}
		aria-describedby={describedBy(slot, leaf)}
	/>
	{#if problems[slot]}
		<p id="{id}-{slot}-problem" class="text-sm text-destructive">{problems[slot]}</p>
	{/if}
{/snippet}

<section aria-labelledby="{id}-components-heading" class="flex flex-col gap-3">
	<h3 id="{id}-components-heading" class="font-semibold">{m.grading_components_heading()}</h3>
	<ul class="flex flex-col gap-4">
		{#each rows as row, index (row.key)}
			{const number = $derived(index + 1)}
			<li class="flex flex-wrap items-start gap-3 border-b pb-4">
				<div class="flex min-w-0 flex-1 basis-48 flex-col gap-2">
					{@render field(row, 'name', m.grading_component_name_label({ number }))}
				</div>
				<div class="flex w-48 flex-col gap-2">
					{@render field(row, 'weight', m.grading_component_weight_label({ number }))}
				</div>
				<Button
					variant="ghost"
					size="icon"
					class="mt-5.5"
					aria-label={m.action_delete_item({
						name: row.name.trim() || m.grading_component_fallback({ number })
					})}
					onclick={() => remove(index)}
				>
					<TrashIcon />
				</Button>
			</li>
		{/each}
	</ul>
	<Button id="{id}-add-component" variant="outline" class="self-start" onclick={add}>
		<PlusIcon aria-hidden="true" />
		{m.grading_component_add()}
	</Button>
	<output class="font-medium">{totalText()}</output>
	{#if totalProblem}
		<p id="{id}-components-problem" class="text-sm text-destructive">{totalProblem}</p>
	{/if}
</section>
