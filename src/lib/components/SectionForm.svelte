<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';
	import type { Course, Program, Term } from '#lib/server/catalog.ts';

	type Choice = 'termId' | 'courseId' | 'programId';
	type Option = { value: string; label: string };
	type Props = { oncreated: (section: SectionView) => void };

	let { oncreated }: Readonly<Props> = $props();

	const id = $props.id();
	const MAXIMUM_NAME_LENGTH = 30;
	const EMPTY = { termId: '', courseId: '', programId: '', name: '' };
	const REQUIRED: Record<keyof typeof EMPTY, () => string> = {
		termId: () => m.section_term_required(),
		courseId: () => m.section_course_required(),
		programId: () => m.section_program_required(),
		name: () => m.section_name_required()
	};
	const FIELDS = ['termId', 'courseId', 'programId', 'name'] as const;
	const FAILURES: Record<string, () => string> = {
		already_exists: () => m.section_twin(),
		network_error: () => m.failure_network(),
		unauthenticated: () => m.failure_session_ended()
	};

	let isOpen = $state(false);
	let isPending = $state(false);
	let hasSubmitted = $state(false);
	let failure = $state('');
	let status = $state<'loading' | 'ready' | 'failed'>('loading');
	let programs = $state<Program[]>([]);
	let courses = $state<Course[]>([]);
	let terms = $state<Term[]>([]);
	let values = $state({ ...EMPTY });

	const isCatalogIncomplete = $derived(
		programs.length === 0 || courses.length === 0 || terms.length === 0
	);
	const course = $derived(courses.find((candidate) => candidate.id === values.courseId));
	const offeredPrograms = $derived(
		course?.programId ? programs.filter((program) => program.id === course.programId) : programs
	);
	const missing = $derived(FIELDS.filter((field) => values[field].trim() === ''));

	const termOptions = $derived(terms.map((term) => ({ value: term.id, label: termLabel(term) })));
	const courseOptions = $derived(
		courses.map((candidate) => ({ value: candidate.id, label: courseLabel(candidate) }))
	);
	const programOptions = $derived(
		offeredPrograms.map((program) => ({ value: program.id, label: program.name }))
	);

	function termLabel({ parity, startYear }: Term): string {
		return m.term_label({ parity, startYear, endYear: startYear + 1 });
	}

	function courseLabel({ name, programId }: Course): string {
		const owner = programs.find((program) => program.id === programId);
		return owner ? m.name_with_note({ name, note: owner.name }) : name;
	}

	function errorOf(field: keyof typeof EMPTY): string {
		return hasSubmitted && missing.includes(field) ? REQUIRED[field]() : '';
	}

	function followCourse() {
		if (offeredPrograms.length === 1) values.programId = offeredPrograms[0]?.id ?? '';
	}

	async function loadCatalog() {
		status = 'loading';
		try {
			[{ programs }, { courses }, { terms }] = await Promise.all([
				apiRequest<{ programs: Program[] }>('/api/programs'),
				apiRequest<{ courses: Course[] }>('/api/courses'),
				apiRequest<{ terms: Term[] }>('/api/terms')
			]);
			values = { ...EMPTY, termId: terms[0]?.id ?? '' };
			followCourse();
			status = 'ready';
			await tick();
			document.getElementById(isCatalogIncomplete ? `${id}-catalog` : `${id}-termId`)?.focus();
		} catch (error) {
			failure = (FAILURES[failureCode(error)] ?? m.catalog_failed)();
			status = 'failed';
		}
	}

	function changeOpen(shouldOpen: boolean) {
		if (!shouldOpen) return;
		hasSubmitted = false;
		failure = '';
		void loadCatalog();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		hasSubmitted = true;
		failure = '';
		if (missing[0]) return document.getElementById(`${id}-${missing[0]}`)?.focus();

		isPending = true;
		try {
			const { section } = await apiRequest<{ section: SectionView }>('/api/sections', {
				method: 'POST',
				body: values
			});
			isOpen = false;
			oncreated(section);
		} catch (error) {
			failure = (FAILURES[failureCode(error)] ?? m.failure_unexpected)();
		} finally {
			isPending = false;
		}
	}
</script>

{#snippet problem(field: keyof typeof EMPTY)}
	{#if errorOf(field)}
		<p id="{id}-{field}-error" class="text-sm text-destructive">{errorOf(field)}</p>
	{/if}
{/snippet}

{#snippet choice(field: Choice, label: string, options: Option[], onchange?: () => void)}
	<div class="flex flex-col gap-2">
		<Label for="{id}-{field}">{label}</Label>
		<select
			id="{id}-{field}"
			bind:value={values[field]}
			{onchange}
			aria-invalid={errorOf(field) ? true : undefined}
			aria-describedby={errorOf(field) ? `${id}-${field}-error` : undefined}
			class="h-9 w-full min-w-0 rounded-md border border-input bg-popover px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive md:text-sm"
		>
			<option value="" disabled>{m.section_choose()}</option>
			{#each options as option (option.value)}
				<option value={option.value}>{option.label}</option>
			{/each}
		</select>
		{@render problem(field)}
	</div>
{/snippet}

{#snippet form()}
	<form novalidate onsubmit={submit} class="flex flex-col gap-4">
		{@render choice('termId', m.term_heading(), termOptions)}
		{@render choice('courseId', m.course_label(), courseOptions, followCourse)}
		{@render choice('programId', m.program_label(), programOptions)}
		<div class="flex flex-col gap-2">
			<Label for="{id}-name">{m.section_name_label()}</Label>
			<Input
				id="{id}-name"
				bind:value={values.name}
				maxlength={MAXIMUM_NAME_LENGTH}
				autocomplete="off"
				aria-invalid={errorOf('name') ? true : undefined}
				aria-describedby={errorOf('name') ? `${id}-name-error` : undefined}
			/>
			{@render problem('name')}
		</div>
		<Button type="submit" aria-disabled={isPending} class="self-end aria-disabled:opacity-70">
			{isPending ? m.action_saving() : m.section_create()}
		</Button>
		<p role="status" class="sr-only">{isPending ? m.action_saving() : ''}</p>
	</form>
{/snippet}

<Dialog.Root bind:open={isOpen} onOpenChange={changeOpen}>
	<Dialog.Trigger>
		{#snippet child({ props })}
			<Button {...props}>
				<PlusIcon aria-hidden="true" />
				{m.section_create()}
			</Button>
		{/snippet}
	</Dialog.Trigger>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title class="text-lg">{m.section_create()}</Dialog.Title>
			<Dialog.Description>{m.section_create_description()}</Dialog.Description>
		</Dialog.Header>
		<div role="alert" class="empty:hidden">
			{#if failure}
				<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
			{/if}
		</div>
		{#if status === 'loading'}
			<p role="status" class="text-muted-foreground">{m.session_loading()}</p>
		{:else if status === 'ready' && isCatalogIncomplete}
			<p>{m.section_needs_catalog()}</p>
			<a
				id="{id}-catalog"
				href={resolve('/catalog')}
				class="py-1 text-brand underline underline-offset-4"
			>
				{m.section_open_catalog()}
			</a>
		{:else if status === 'ready'}
			{@render form()}
		{/if}
	</Dialog.Content>
</Dialog.Root>
