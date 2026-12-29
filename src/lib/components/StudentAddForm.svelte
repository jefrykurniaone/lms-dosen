<script lang="ts">
	import UserPlusIcon from '@lucide/svelte/icons/user-plus';
	import { onDestroy, tick } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import {
		cleanStudentNumber,
		cleanText,
		MAXIMUM_STUDENT_NAME_LENGTH,
		rowProblem,
		type RowProblem
	} from '#lib/student-import/classify-rows.ts';
	import {
		continueImport,
		fetchPreviews,
		isFinished,
		startImport,
		stopImport,
		type ImportRun
	} from '#lib/student-import/send-batches.ts';

	type Field = 'studentNumber' | 'name';
	type Props = { sectionId: string; onenrolled: () => Promise<void> };

	let { sectionId, onenrolled }: Readonly<Props> = $props();

	const id = $props.id();
	const EMPTY = { studentNumber: '', name: '' };
	const NUMBER_FIELD = 'studentNumber';
	const NAME_FIELD = 'name';
	const PROBLEMS: Partial<Record<RowProblem, { field: Field; text: () => string }>> = {
		number_missing: { field: NUMBER_FIELD, text: () => m.student_number_required() },
		number_invalid: { field: NUMBER_FIELD, text: () => m.student_number_invalid() },
		name_missing: { field: NAME_FIELD, text: () => m.name_required() },
		name_too_long: {
			field: NAME_FIELD,
			text: () => m.student_name_too_long({ maximum: MAXIMUM_STUDENT_NAME_LENGTH })
		}
	};
	const FAILURES: Record<string, () => string> = {
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		unauthenticated: () => m.import_session_ended()
	};

	let isOpen = $state(false);
	let isPending = $state(false);
	let isLeaving = $state(false);
	let hasCopied = $state(false);
	let error = $state<{ field: Field; text: string } | null>(null);
	let failure = $state('');
	let copyResult = $state('');
	let knownName = $state<string | null>(null);
	let values = $state({ ...EMPTY });
	let run = $state<ImportRun | null>(null);

	const enrolled = $derived(run && isFinished(run) ? run.enrolled[0] : undefined);
	const isUnfinished = $derived(run !== null && !isFinished(run));
	const isAtRisk = $derived(
		isOpen && (isUnfinished || (Boolean(enrolled?.password) && !hasCopied))
	);
	const submitLabel = $derived.by(() => {
		if (isPending) return m.action_saving();
		if (isUnfinished) return m.action_retry();
		return knownName ? m.student_add_known_confirm({ name: knownName }) : m.student_add();
	});

	function reset() {
		if (run) stopImport(run);
		run = null;
		values = { ...EMPTY };
		knownName = null;
		error = null;
		failure = '';
		copyResult = '';
		hasCopied = false;
		isLeaving = false;
	}

	async function focusOn(name: string) {
		await tick();
		document.getElementById(`${id}-${name}`)?.focus();
	}

	function askBeforeLeaving() {
		isLeaving = true;
		void focusOn('leave');
	}

	function changeOpen(shouldOpen: boolean) {
		if (!shouldOpen && isAtRisk) return askBeforeLeaving();
		if (shouldOpen) reset();
		isOpen = shouldOpen;
	}

	function discard() {
		if (isUnfinished) void onenrolled();
		isOpen = false;
	}

	function reject(field: Field, text: string) {
		error = { field, text };
		void focusOn(field);
	}

	async function lookUp(studentNumber: string, name: string): Promise<boolean> {
		const [preview] = await fetchPreviews(sectionId, [studentNumber]);
		const accountName = preview?.accountName ?? name;
		if (!preview || preview.status === 'unavailable') {
			reject(NUMBER_FIELD, m.student_number_unavailable());
			return false;
		}
		if (preview.status === 'enrolled') {
			reject(NUMBER_FIELD, m.student_add_already({ name: accountName }));
			return false;
		}
		const hasAccount = preview.status === 'has_account';
		if (hasAccount && accountName !== name && knownName !== accountName) {
			knownName = accountName;
			return false;
		}
		run = startImport(sectionId, [{ studentNumber, name: accountName, hasAccount }]);
		return true;
	}

	async function enroll() {
		const studentNumber = cleanStudentNumber(values.studentNumber);
		const name = cleanText(values.name);
		const problem = rowProblem({ rowNumber: 1, studentNumber, name, isNumberExact: true });
		const shown = problem && PROBLEMS[problem];
		if (shown) return reject(shown.field, shown.text());

		if (!run && !(await lookUp(studentNumber, name))) return;
		if (!run) return;
		await continueImport(run);
		if (!enrolled) return;
		if (enrolled.outcome === 'refused') {
			run = null;
			return reject(NUMBER_FIELD, m.student_number_unavailable());
		}
		void onenrolled();
		await focusOn('result');
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		error = null;
		failure = '';
		isPending = true;
		try {
			await enroll();
		} catch (cause) {
			failure = (FAILURES[failureCode(cause)] ?? m.failure_unexpected)();
		} finally {
			isPending = false;
		}
	}

	async function copyPassword(password: string) {
		try {
			await navigator.clipboard.writeText(password);
			hasCopied = true;
			isLeaving = false;
			copyResult = m.student_password_copied();
		} catch (cause) {
			failureCode(cause);
			copyResult = m.student_password_copy_failed();
		}
	}

	beforeNavigate((navigation) => {
		if (!isAtRisk) return;
		navigation.cancel();
		askBeforeLeaving();
	});
	onDestroy(reset);
</script>

{#snippet field(name: Field, label: string)}
	<div class="flex flex-col gap-2">
		<Label for="{id}-{name}">{label}</Label>
		<Input
			id="{id}-{name}"
			bind:value={values[name]}
			oninput={() => (knownName = null)}
			readonly={isPending || isUnfinished}
			autocomplete="off"
			aria-invalid={error?.field === name ? true : undefined}
			aria-describedby={error?.field === name ? `${id}-${name}-error` : undefined}
		/>
		{#if error?.field === name}
			<p id="{id}-{name}-error" class="text-destructive">{error.text}</p>
		{/if}
	</div>
{/snippet}

{#snippet form()}
	<form novalidate onsubmit={submit} class="flex flex-col gap-4">
		{@render field(NUMBER_FIELD, m.student_number())}
		{@render field(NAME_FIELD, m.student_name())}
		<div role="alert" class="empty:hidden">
			{#if failure}
				<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
			{:else if knownName}
				<p class="rounded-md border border-input px-3 py-2">
					{m.student_add_known({ name: knownName })}
				</p>
			{/if}
		</div>
		<Button
			type="submit"
			aria-disabled={isPending}
			class="h-auto min-h-9 self-end whitespace-normal aria-disabled:opacity-70"
		>
			{submitLabel}
		</Button>
		<p role="status" class="sr-only">{isPending ? m.action_saving() : ''}</p>
	</form>
{/snippet}

{#snippet result(name: string, password: string | null)}
	<div class="flex flex-col gap-3">
		<p id="{id}-result" tabindex="-1" class="font-medium wrap-anywhere outline-none">
			{m.student_added({ name })}
		</p>
		{#if password}
			<p>{m.student_password_once()}</p>
			<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
				<dt class="text-muted-foreground">{m.student_number()}</dt>
				<dd class="wrap-anywhere">{enrolled?.studentNumber}</dd>
				<dt class="text-muted-foreground">{m.student_password()}</dt>
				<dd class="font-mono text-base wrap-anywhere select-all">{password}</dd>
			</dl>
			<div class="flex flex-wrap items-center justify-end gap-2">
				<p role="status" class="flex-1">{copyResult}</p>
				<Button onclick={() => copyPassword(password)}>{m.student_password_copy()}</Button>
			</div>
		{:else}
			<p>{m.student_added_known({ name })}</p>
		{/if}
	</div>
{/snippet}

{#snippet leaving()}
	<div class="flex flex-col gap-3 rounded-md border border-destructive p-3">
		<p id="{id}-leave" tabindex="-1" class="font-medium outline-none">{m.leave_heading()}</p>
		<p>{isUnfinished ? m.student_leave_unfinished() : m.student_leave_password()}</p>
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="outline" onclick={() => (isLeaving = false)}>{m.leave_back()}</Button>
			<Button variant="destructive" onclick={discard}>{m.leave_anyway()}</Button>
		</div>
	</div>
{/snippet}

<Dialog.Root
	bind:open={() => isOpen, changeOpen}
	onOpenChangeComplete={(isShown) => !isShown && reset()}
>
	<Dialog.Trigger>
		{#snippet child({ props })}
			<Button {...props} variant="outline">
				<UserPlusIcon aria-hidden="true" />
				{m.student_add()}
			</Button>
		{/snippet}
	</Dialog.Trigger>
	<Dialog.Content interactOutsideBehavior="ignore">
		<Dialog.Header>
			<Dialog.Title class="pr-8 text-lg">{m.student_add()}</Dialog.Title>
			<Dialog.Description>{m.student_add_description()}</Dialog.Description>
		</Dialog.Header>
		{#if isLeaving}
			{@render leaving()}
		{/if}
		{#if enrolled}
			{@render result(enrolled.name, enrolled.password)}
		{:else}
			{@render form()}
		{/if}
	</Dialog.Content>
</Dialog.Root>
