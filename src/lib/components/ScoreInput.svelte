<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import {
		formatHundredths,
		parseHundredths,
		type ParsedHundredths
	} from '#lib/scoring/score-text.ts';

	type Props = {
		id: string;
		label: string;
		value: number | null;
		failure: string | null;
		note?: string;
		shouldSaveUnchanged?: boolean;
		onsave: (value: number | null) => void;
		onretry: () => void;
		onrevert: () => void;
		onmove?: (step: 1 | -1) => void;
		ontype?: (draft: ParsedHundredths | null) => void;
		onfocus?: () => void;
	};

	let {
		id,
		label,
		value,
		failure,
		note = '',
		shouldSaveUnchanged = false,
		onsave,
		onretry,
		onrevert,
		onmove,
		ontype,
		onfocus
	}: Readonly<Props> = $props();

	const PROBLEMS = {
		invalid: () => m.scores_invalid(),
		out_of_range: () => m.scores_out_of_range(),
		too_precise: () => m.scores_too_precise()
	};
	const FIELD =
		'h-8 w-20 rounded-md border border-input bg-card px-2 text-right text-base tabular-nums outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive md:text-sm';
	const EMPTY =
		'not-focus:bg-[repeating-linear-gradient(135deg,transparent_0_5px,var(--border)_5px_6px)]';

	let input = $state<HTMLInputElement>();
	let draft = $state<string | null>(null);
	let hasTried = $state(false);

	const saved = $derived(value === null ? '' : formatHundredths(value, getLocale()));
	const text = $derived(draft ?? saved);
	const problem = $derived.by(() => {
		if (!hasTried || draft === null) return '';
		const parsed = parseHundredths(draft);
		return 'problem' in parsed ? PROBLEMS[parsed.problem]() : '';
	});
	const description = $derived(
		[problem && `${id}-problem`, failure && `${id}-failure`, note && `${id}-note`]
			.filter(Boolean)
			.join(' ')
	);

	function type(next: string) {
		draft = next;
		ontype?.(parseHundredths(next));
	}

	function stopTyping() {
		if (draft === null) return;
		draft = null;
		hasTried = false;
		ontype?.(null);
	}

	function commit(shouldSave: boolean): boolean {
		if (draft === null && !shouldSave) return true;
		const parsed = draft === null ? { value } : parseHundredths(draft);
		if ('problem' in parsed) {
			hasTried = true;
			return false;
		}
		const isChanged = parsed.value !== value || failure !== null;
		if (isChanged || shouldSave) onsave(parsed.value);
		stopTyping();
		return true;
	}

	async function revert(event: KeyboardEvent) {
		if (draft === null && failure === null) return;
		event.stopPropagation();
		event.preventDefault();
		stopTyping();
		if (failure !== null) onrevert();
		await tick();
		input?.select();
	}

	function leave(event: KeyboardEvent, step: 1 | -1, shouldSave: boolean) {
		event.preventDefault();
		if (commit(shouldSave)) onmove?.(step);
	}

	function press(event: KeyboardEvent) {
		if (event.key === 'Enter') return leave(event, 1, shouldSaveUnchanged);
		if (event.key === 'ArrowDown') return leave(event, 1, false);
		if (event.key === 'ArrowUp') return leave(event, -1, false);
		if (event.key === 'Escape') void revert(event);
	}

	function retry() {
		onretry();
		input?.focus();
	}

	function enter() {
		input?.select();
		onfocus?.();
	}

	onDestroy(stopTyping);
</script>

<div class="flex flex-col items-end gap-1">
	<input
		bind:this={input}
		{id}
		bind:value={() => text, type}
		type="text"
		inputmode="decimal"
		enterkeyhint={onmove ? 'next' : 'done'}
		autocomplete="off"
		placeholder="–"
		aria-label={label}
		aria-invalid={problem ? true : undefined}
		aria-describedby={description || undefined}
		class={[FIELD, text === '' && EMPTY, failure && 'border-2 border-destructive']}
		onfocus={enter}
		onblur={() => commit(false)}
		onkeydown={press}
	/>
	{#if problem}
		<p id="{id}-problem" role="alert" class="w-28 text-right text-xs text-destructive">{problem}</p>
	{/if}
	{#if note}
		<p id="{id}-note" class="text-xs text-muted-foreground">{note}</p>
	{/if}
	{#if failure}
		<p id="{id}-failure" class="text-xs font-medium text-destructive">{m.scores_not_saved()}</p>
		<Button variant="outline" size="xs" aria-label={m.scores_retry_cell({ label })} onclick={retry}>
			{m.action_retry()}
		</Button>
	{/if}
</div>
