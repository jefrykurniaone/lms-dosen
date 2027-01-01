<script lang="ts">
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { apiRequest, ApiRequestError } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import SchemeBoundaries from '#lib/components/SchemeBoundaries.svelte';
	import SchemeComponents from '#lib/components/SchemeComponents.svelte';
	import SchemeImpact from '#lib/components/SchemeImpact.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { defaultScheme } from '#lib/scoring/default-scheme.ts';
	import {
		MAXIMUM_SCHEME_NAME_LENGTH,
		schemeProblems,
		type SchemeDraft,
		type ValidScheme
	} from '#lib/scoring/scheme-rules.ts';
	import { formatHundredths, parseHundredths } from '#lib/scoring/score-text.ts';
	import type { ImpactConfirmation } from '#lib/scoring/scheme-impact.ts';
	import type { ApiErrorField } from '#lib/server/api-error.ts';
	import type { SchemeView } from '#lib/server/grading-schemes.ts';

	type ComponentRow = { key: number; id: string | null; name: string; weight: string };
	type LetterRow = { key: number; name: string; minimum: string };

	let { sectionId }: Readonly<{ sectionId: string }> = $props();

	const id = $props.id();
	const session = getSessionState();
	const path = $derived(`/api/sections/${sectionId}/grading-scheme`);
	const MESSAGES: Record<string, () => string> = {
		'name.required': () => m.grading_name_required(),
		'name.too_long': () => m.grading_name_too_long({ maximum: MAXIMUM_SCHEME_NAME_LENGTH }),
		'name.duplicate': () => m.grading_name_duplicate(),
		'weight.required': () => m.grading_weight_required(),
		'weight.invalid': () => m.grading_weight_invalid(),
		'weight.out_of_range': () => m.grading_weight_out_of_range(),
		'weight.too_precise': () => m.grading_number_too_precise(),
		'minimum.required': () => m.grading_minimum_required(),
		'minimum.invalid': () => m.grading_minimum_invalid(),
		'minimum.out_of_range': () => m.grading_minimum_out_of_range(),
		'minimum.too_precise': () => m.grading_number_too_precise(),
		'minimum.not_zero': () => m.grading_minimum_not_zero(),
		'minimum.not_ascending': () => m.grading_minimum_not_ascending(),
		'minimum.not_descending': () => m.grading_minimum_not_descending(),
		'components.required': () => m.grading_components_required(),
		'components.not_full': () => m.grading_components_not_full(),
		'letterGrades.required': () => m.grading_letters_required(),
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		unauthenticated: () => m.failure_session_ended()
	};
	let lastKey = 0;

	let view = $state<SchemeView | null>(null);
	let components = $state<ComponentRow[]>([]);
	let rubric = $state<string[]>([]);
	let letters = $state<LetterRow[]>([]);
	let problems = $state<Partial<Record<string, string>>>({});
	let failure = $state('');
	let isStale = $state(false);
	let isPending = $state(false);
	let impact = $state<ImpactConfirmation>();

	const notice = $derived(isStale ? m.grading_changed() : failure);

	function newKey(): number {
		lastKey += 1;
		return lastKey;
	}

	function textOf(code: string): string {
		return (MESSAGES[code] ?? m.failure_unexpected)();
	}

	function listOf(names: string[]): string {
		return new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(names);
	}

	function numberText(value: number): string {
		return formatHundredths(value, getLocale());
	}

	function componentRow({ id, name, weight }: ValidScheme['components'][number]): ComponentRow {
		return { key: newKey(), id, name, weight: numberText(weight) };
	}

	function fill(next: SchemeView) {
		const shown =
			next.scheme ??
			defaultScheme({
				assignments: m.grading_default_assignments(),
				quizzes: m.grading_default_quizzes(),
				participation: m.grading_default_participation(),
				midterm: m.grading_default_midterm(),
				finalExam: m.grading_default_final_exam()
			});
		view = next;
		components = shown.components.map(componentRow);
		rubric = shown.rubricMinimums.map(numberText);
		letters = shown.letterGrades.map(({ name, minimum }) => ({
			key: newKey(),
			name,
			minimum: numberText(minimum)
		}));
		problems = {};
		isStale = false;
	}

	async function load() {
		failure = '';
		try {
			fill(await apiRequest<SchemeView>(path));
		} catch (error) {
			const code = failureCode(error);
			if (code === 'unauthenticated') session.user = null;
			failure = textOf(code);
		}
	}

	async function focus(target: string): Promise<boolean> {
		await tick();
		const element = document.getElementById(`${id}-${target}`);
		element?.focus();
		return element !== null;
	}

	async function reload() {
		await load();
		if (!failure) await focus(`components.${components[0]?.key}.name`);
	}

	function numberOf(text: string): number | null {
		const parsed = parseHundredths(text);
		return 'value' in parsed ? parsed.value : Number.NaN;
	}

	function draftOf(): SchemeDraft {
		return {
			components: components.map(({ id, name, weight }) => ({
				id,
				name,
				weight: numberOf(weight)
			})),
			rubricMinimums: rubric.map(numberOf),
			letterGrades: letters.map(({ name, minimum }) => ({ name, minimum: numberOf(minimum) }))
		};
	}

	function typedProblems(): ApiErrorField[] {
		const typed = [
			...components.map(({ weight }, index) => [`components.${index}.weight`, weight] as const),
			...rubric.map((text, index) => [`rubricMinimums.${index}`, text] as const),
			...letters.map(({ minimum }, index) => [`letterGrades.${index}.minimum`, minimum] as const)
		];
		return typed.flatMap(([field, text]) => {
			const parsed = parseHundredths(text);
			return 'problem' in parsed ? [{ field, code: parsed.problem }] : [];
		});
	}

	function slotOf(field: string): string {
		const [group = '', index, leaf] = field.split('.');
		const lists: Partial<Record<string, { key: number }[]>> = {
			components,
			letterGrades: letters
		};
		const row = lists[group]?.[Number(index)];
		return row ? `${group}.${row.key}.${leaf}` : field;
	}

	function kindOf(field: string): string {
		if (field.startsWith('rubricMinimums.')) return 'minimum';
		return field.split('.').at(-1) ?? field;
	}

	function targetOf(slot: string): string {
		const [first] = components;
		const targets: Partial<Record<string, string>> = {
			components: first ? `components.${first.key}.weight` : 'add-component',
			letterGrades: 'add-letter'
		};
		return targets[slot] ?? slot;
	}

	async function show(fields: ApiErrorField[]) {
		problems = Object.fromEntries(
			fields.map(({ field, code }) => [slotOf(field), textOf(`${kindOf(field)}.${code}`)])
		);
		const [first = ''] = Object.keys(problems);
		if (!(await focus(targetOf(first)))) failure = m.failure_unexpected();
	}

	async function restore(refused: ApiErrorField[]) {
		const ids = refused.map(({ field }) => field.split('.')[1]);
		const saved = view?.scheme?.components ?? [];
		const returned = saved.flatMap((component, position) =>
			ids.includes(component.id) ? [{ position, row: componentRow(component) }] : []
		);
		const [first] = returned;
		if (!first) {
			failure = m.grading_removal_refused();
			return;
		}
		for (const { position, row } of returned) components.splice(position, 0, row);
		problems = Object.fromEntries(
			returned.map(({ row }) => [`components.${row.key}.name`, m.grading_component_in_use()])
		);
		const names = listOf(returned.map(({ row }) => row.name));
		failure = m.grading_components_in_use({ names });
		await focus(`components.${first.row.key}.name`);
	}

	async function explain(error: unknown) {
		const code = failureCode(error);
		const fields = error instanceof ApiRequestError ? error.fields : [];
		if (code === 'component_in_use') return restore(fields);
		isStale = code === 'grading_scheme_changed';
		if (isStale) return;
		if (fields.length > 0) return show(fields);
		failure = textOf(code);
	}

	async function save(scheme: ValidScheme, button: HTMLElement | null) {
		isPending = true;
		const sent = [...components];
		try {
			if (!(await impact!.confirm(view!, { kind: 'scheme', ...scheme }, button))) return;
			const body = { revision: view?.scheme?.revision ?? null, ...scheme };
			const answer = await apiRequest<SchemeView>(path, { method: 'PUT', body });
			view = answer;
			isStale = false;
			for (const [index, row] of sent.entries()) {
				row.id = answer.scheme?.components[index]?.id ?? null;
			}
			toast.success(m.grading_saved());
		} catch (error) {
			await explain(error);
		} finally {
			isPending = false;
		}
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		failure = '';
		problems = {};
		const draft = draftOf();
		const found = [...schemeProblems(draft), ...typedProblems()];
		if (found.length > 0) return void show(found);
		void save(draft as ValidScheme, event.submitter);
	}

	void load();
</script>

{#if view}
	<div class="border-t px-4 py-4">
		<div class="flex max-w-2xl flex-col gap-6">
			<p class="wrap-anywhere">
				{m.grading_applies_to({ names: listOf(view.parallelSections.map(({ name }) => name)) })}
			</p>
			{#if !view.scheme}
				<p class="rounded-md border border-brand px-3 py-2">{m.grading_proposal()}</p>
			{/if}
			<form novalidate onsubmit={submit} class="flex min-w-0 flex-col gap-8">
				<SchemeComponents {id} bind:rows={components} {problems} {newKey} />
				<SchemeBoundaries {id} bind:rubric bind:letters {problems} {newKey} />
				<div role="alert" class="empty:hidden">
					{#if notice}
						<div
							class="flex flex-col items-start gap-2 rounded-md border border-destructive px-3 py-2"
						>
							<p class="text-destructive">{notice}</p>
							{#if isStale}
								<Button variant="outline" onclick={reload}>{m.grading_reload()}</Button>
								{#if failure}<p class="text-destructive">{failure}</p>{/if}
							{/if}
						</div>
					{/if}
				</div>
				<Button type="submit" aria-disabled={isPending} class="self-start aria-disabled:opacity-70">
					{isPending ? m.action_saving() : m.grading_save()}
				</Button>
				<p role="status" class="sr-only">{isPending ? m.action_saving() : ''}</p>
			</form>
			<SchemeImpact bind:this={impact} />
		</div>
	</div>
{:else if failure}
	<div role="alert" class="flex flex-col items-start gap-3 border-t px-4 py-6">
		<p>{m.grading_failed()} {failure}</p>
		<Button variant="outline" onclick={load}>{m.action_retry()}</Button>
	</div>
{:else}
	<p role="status" class="border-t px-4 py-6 text-muted-foreground">{m.session_loading()}</p>
{/if}
