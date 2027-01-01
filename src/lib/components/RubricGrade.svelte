<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { rubricIndexOf } from '#lib/scoring/grades.ts';
	import { rubricTexts } from '#lib/scoring/rubric-texts.ts';

	type Props = { value: number | null; minimums: readonly number[]; isNameOnly?: boolean };

	let { value, minimums, isNameOnly = false }: Readonly<Props> = $props();

	const texts = rubricTexts(m);
	const grade = $derived(value === null ? undefined : texts[rubricIndexOf(value, minimums)]);
</script>

{#if grade && isNameOnly}
	{grade.name}
{:else if grade}
	<p class="font-semibold">{grade.name}</p>
	<p>{grade.criterion}</p>
{/if}
