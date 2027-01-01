<script lang="ts">
	import { untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { apiRequest, ApiRequestError } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import SchemeImpact from '#lib/components/SchemeImpact.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Checkbox } from '#lib/components/ui/checkbox/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { ImpactConfirmation, SchemeChange } from '#lib/scoring/scheme-impact.ts';
	import { MAXIMUM_SCHEME_NAME_LENGTH } from '#lib/scoring/scheme-rules.ts';
	import type { ParallelSection, Scheme, SchemeAssessment } from '#lib/server/grading-schemes.ts';

	type Props = {
		sectionId: string;
		scheme: Scheme;
		parallelSections: ParallelSection[];
		assessment?: SchemeAssessment & { componentId: string };
		assignment?: { id: string; title: string };
		returnTo: string[];
		onchanged: () => Promise<void>;
	};

	let props: Readonly<Props> = $props();

	const id = $props.id();
	const NEW = '';
	const SELECT =
		'h-9 w-full min-w-0 rounded-md border border-input bg-popover px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring md:text-sm';
	const FAILURES: Record<string, () => string> = {
		'name.required': () => m.assessments_name_required(),
		'name.too_long': () => m.assessments_name_too_long(),
		'name.taken': () => m.assessments_name_taken(),
		'componentId.unavailable': () => m.assessments_component_gone(),
		'assignmentId.unavailable': () => m.assignments_missing(),
		assessment_linked: () => m.assessments_link_taken(),
		assessment_scored: () => m.assessments_scored(),
		assessment_not_found: () => m.assessments_gone(),
		assignment_not_found: () => m.assignments_missing(),
		section_not_found: () => m.section_missing_description(),
		network_error: () => m.failure_network(),
		unauthenticated: () => m.failure_session_ended()
	};

	const offered = $derived(
		props.scheme.components
			.flatMap(({ assessments }) => assessments)
			.filter(({ assignmentId }) => assignmentId === null)
	);
	const initial = untrack(initialValues);

	let isOpen = $state(true);
	let isPending = $state(false);
	let hasSubmitted = $state(false);
	let failure = $state('');
	let choice = $state(initial.choice);
	let name = $state(initial.name);
	let componentId = $state(initial.componentId);
	let hasRubric = $state(initial.hasRubric);
	let impact = $state<ImpactConfirmation>();

	const isLinking = $derived(choice !== NEW);
	const nameError = $derived(
		hasSubmitted && !isLinking && name.trim() === '' ? m.assessments_name_required() : ''
	);
	const title = $derived(titleOf());
	const description = $derived(descriptionOf());

	function initialValues() {
		const { assessment, assignment, scheme } = props;
		const wanted = assignment?.title.toLowerCase();
		const twin = offered.find((other) => other.name.toLowerCase() === wanted);
		return {
			choice: twin?.id ?? NEW,
			name: assessment?.name ?? assignment?.title ?? '',
			componentId: assessment?.componentId ?? scheme.components[0]?.id ?? '',
			hasRubric: assessment?.hasRubric ?? assignment !== undefined
		};
	}

	function titleOf(): string {
		if (props.assignment) return m.assessments_link_add();
		return props.assessment ? m.assessments_edit_title() : m.assessments_add();
	}

	function descriptionOf(): string {
		if (isLinking) return m.assessments_link_only_here();
		const others = props.parallelSections.filter((section) => section.id !== props.sectionId);
		if (others.length === 0) return m.assessments_shared();
		const names = new Intl.ListFormat(getLocale()).format(others.map((section) => section.name));
		return m.assessments_parallel({ names });
	}

	function failureOf(error: unknown): string {
		const field = error instanceof ApiRequestError ? error.fields[0] : undefined;
		const key = field ? `${field.field}.${field.code}` : failureCode(error);
		return (FAILURES[key] ?? m.failure_unexpected)();
	}

	function preparedWrite(): () => Promise<void> {
		const { sectionId, assessment, assignment } = props;
		const base = `/api/sections/${sectionId}`;
		if (isLinking) {
			const path = `${base}/assessment-links/${assignment?.id}`;
			const body = { assessmentId: choice };
			return () => apiRequest(path, { method: 'PUT', body });
		}
		const fields = { name: name.trim(), componentId, hasRubric };
		if (assessment) {
			const path = `${base}/assessments/${assessment.id}`;
			return () => apiRequest(path, { method: 'PATCH', body: fields });
		}
		const body = { ...fields, assignmentId: assignment?.id ?? null };
		return () => apiRequest(`${base}/assessments`, { method: 'POST', body });
	}

	function changeOf(): SchemeChange | null {
		if (isLinking) return null;
		const { assessment } = props;
		if (!assessment) return { kind: 'add', componentId };
		return { kind: 'move', assessmentId: assessment.id, componentId };
	}

	async function save(button: HTMLElement | null) {
		isPending = true;
		const saved = offered.find((other) => other.id === choice)?.name ?? name.trim();
		const write = preparedWrite();
		try {
			if (!(await impact!.confirm(props, changeOf(), button))) return;
			await write();
			await props.onchanged();
			isOpen = false;
			toast.success(m.assessments_saved({ name: saved }));
		} catch (error) {
			await props.onchanged();
			failure = failureOf(error);
		} finally {
			isPending = false;
		}
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		hasSubmitted = true;
		failure = '';
		if (!isLinking && name.trim() === '') return document.getElementById(`${id}-name`)?.focus();
		void save(event.submitter);
	}

	function changeOpen(shouldOpen: boolean) {
		if (!isPending) isOpen = shouldOpen;
	}

	function restoreFocus(event: Event) {
		event.preventDefault();
		const found = props.returnTo.map((target) => document.getElementById(target));
		found.find((element) => element !== null)?.focus();
	}
</script>

{#snippet fields()}
	<div class="flex flex-col gap-2">
		<Label for="{id}-name">{m.assessments_name_label()}</Label>
		<Input
			id="{id}-name"
			bind:value={name}
			maxlength={MAXIMUM_SCHEME_NAME_LENGTH}
			autocomplete="off"
			aria-invalid={nameError ? true : undefined}
			aria-describedby={nameError ? `${id}-name-error` : undefined}
		/>
		{#if nameError}
			<p id="{id}-name-error" class="text-destructive">{nameError}</p>
		{/if}
	</div>
	<div class="flex flex-col gap-2">
		<Label for="{id}-component">{m.assessments_component_label()}</Label>
		<select id="{id}-component" bind:value={componentId} class={SELECT}>
			{#each props.scheme.components as component (component.id)}
				<option value={component.id}>{component.name}</option>
			{/each}
		</select>
	</div>
	<div class="flex items-center gap-2">
		<Checkbox id="{id}-rubric" bind:checked={hasRubric} />
		<Label for="{id}-rubric" class="min-h-6">{m.assessments_rubric_label()}</Label>
	</div>
{/snippet}

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Content interactOutsideBehavior="ignore" onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug">{title}</Dialog.Title>
		<Dialog.Description class="wrap-anywhere">{description}</Dialog.Description>
		<form class="flex min-w-0 flex-col gap-4" novalidate onsubmit={submit}>
			{#if props.assignment && offered.length > 0}
				<div class="flex flex-col gap-2">
					<Label for="{id}-choice">{m.assessments_choice_label()}</Label>
					<select id="{id}-choice" bind:value={choice} class={SELECT}>
						<option value={NEW}>{m.assessments_choice_new()}</option>
						{#each offered as other (other.id)}
							<option value={other.id}>{other.name}</option>
						{/each}
					</select>
				</div>
			{/if}
			{#if !isLinking}{@render fields()}{/if}
			<div role="alert" class="empty:hidden">
				{#if failure}
					<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
				{/if}
			</div>
			<div class="flex flex-wrap justify-end gap-2">
				<Button variant="outline" onclick={() => changeOpen(false)}>{m.action_cancel()}</Button>
				<Button type="submit" aria-disabled={isPending} class="aria-disabled:opacity-70">
					{isPending ? m.action_saving() : m.action_save()}
				</Button>
			</div>
		</form>
		<p role="status" class="sr-only">{isPending ? m.action_saving() : ''}</p>
		<SchemeImpact bind:this={impact} />
	</Dialog.Content>
</Dialog.Root>
