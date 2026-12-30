<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { generatePassword } from '#lib/generated-password.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { derivePasswordKey } from '#lib/password-key.ts';
	import type { EnrollmentView } from '#lib/server/enrollments.ts';

	type Attempt = { password: string; passwordKey: string };
	type Props = {
		sectionId: string;
		enrollment: EnrollmentView;
		headingId: string;
		onstale: () => void;
	};

	let { sectionId, enrollment, headingId, onstale }: Readonly<Props> = $props();

	const id = $props.id();
	const FAILURES: Record<string, () => string> = {
		enrollment_not_found: () => m.student_gone(),
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		unauthenticated: () => m.failure_session_ended()
	};

	let attempt = $state<Attempt | null>(null);
	let isOpen = $state(true);
	let isPending = $state(false);
	let isConfirmed = $state(false);
	let isRowGone = $state(false);
	let isLeaving = $state(false);
	let hasCopied = $state(false);
	let failure = $state('');
	let copyResult = $state('');
	let round = 0;

	const title = $derived(isConfirmed ? m.student_reset() : m.reset_question(enrollment.student));
	const isUnfinished = $derived(attempt !== null && !isConfirmed);
	const isAtRisk = $derived(isOpen && (isUnfinished || (isConfirmed && !hasCopied)));
	const submitLabel = $derived.by(() => {
		if (isPending) return m.reset_pending();
		return isUnfinished ? m.action_retry() : m.student_reset();
	});

	async function focusOn(name: string) {
		await tick();
		document.getElementById(`${id}-${name}`)?.focus();
	}

	function askBeforeLeaving() {
		isLeaving = true;
		void focusOn('leave');
	}

	function close() {
		round += 1;
		isOpen = false;
	}

	function changeOpen(shouldOpen: boolean) {
		if (shouldOpen) return;
		if (isAtRisk) return askBeforeLeaving();
		close();
	}

	async function prepare(studentNumber: string): Promise<Attempt> {
		const password = generatePassword();
		return { password, passwordKey: await derivePasswordKey(password, studentNumber) };
	}

	function explain(error: unknown) {
		const code = failureCode(error);
		failure = (FAILURES[code] ?? m.failure_unexpected)();
		if (code !== 'enrollment_not_found') return;
		attempt = null;
		isRowGone = true;
		onstale();
		void focusOn('close');
	}

	async function send(asked: number) {
		const { studentNumber } = enrollment.student;
		const prepared = attempt ?? (await prepare(studentNumber));
		if (asked !== round) return;
		attempt = prepared;
		await apiRequest(`/api/sections/${sectionId}/enrollments/${enrollment.id}/password-resets`, {
			method: 'POST',
			body: { passwordKey: prepared.passwordKey }
		});
		if (asked !== round) return;
		isConfirmed = true;
		isLeaving = false;
		await focusOn('result');
	}

	async function confirm() {
		if (isPending) return;
		const asked = round;
		isPending = true;
		failure = '';
		try {
			await send(asked);
		} catch (error) {
			if (asked === round) explain(error);
		} finally {
			if (asked === round) isPending = false;
		}
	}

	async function copyPassword(password: string) {
		try {
			await navigator.clipboard.writeText(password);
			hasCopied = true;
			isLeaving = false;
			copyResult = m.student_password_copied();
		} catch (error) {
			failureCode(error);
			copyResult = m.student_password_copy_failed();
		}
	}

	function restoreFocus(event: Event) {
		if (!isRowGone) return;
		event.preventDefault();
		document.getElementById(headingId)?.focus();
	}

	beforeNavigate((navigation) => {
		if (!isAtRisk) return;
		navigation.cancel();
		askBeforeLeaving();
	});
	onDestroy(() => (round += 1));
</script>

{#snippet question()}
	<p>{m.reset_warning()}</p>
	<div role="alert" class="empty:hidden">
		{#if failure}
			<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
		{/if}
	</div>
	{#if isRowGone}
		<Button id="{id}-close" class="justify-self-end" onclick={close}>
			{m.ui_close()}
		</Button>
	{:else}
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="outline" onclick={() => changeOpen(false)}>{m.action_cancel()}</Button>
			<Button aria-disabled={isPending} class="aria-disabled:opacity-70" onclick={confirm}>
				{submitLabel}
			</Button>
		</div>
		<p role="status" class="sr-only">{isPending ? m.reset_pending() : ''}</p>
	{/if}
{/snippet}

{#snippet result(password: string)}
	<div class="flex flex-col gap-3">
		<p id="{id}-result" tabindex="-1" class="font-medium wrap-anywhere outline-none">
			{m.reset_done(enrollment.student)}
		</p>
		<p>{m.student_password_once()}</p>
		<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
			<dt class="text-muted-foreground">{m.student_number()}</dt>
			<dd class="wrap-anywhere">{enrollment.student.studentNumber}</dd>
			<dt class="text-muted-foreground">{m.password_new_label()}</dt>
			<dd class="font-mono text-base wrap-anywhere select-all">{password}</dd>
		</dl>
		<div class="flex flex-wrap items-center justify-end gap-2">
			<p role="status" class="flex-1">{copyResult}</p>
			<Button onclick={() => copyPassword(password)}>{m.student_password_copy()}</Button>
		</div>
	</div>
{/snippet}

{#snippet leaving()}
	<div class="flex flex-col gap-3 rounded-md border border-destructive p-3">
		<p id="{id}-leave" tabindex="-1" class="font-medium outline-none">{m.leave_heading()}</p>
		<p>{isUnfinished ? m.reset_leave_unfinished() : m.student_leave_password()}</p>
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="outline" onclick={() => (isLeaving = false)}>{m.leave_back()}</Button>
			<Button variant="destructive" onclick={close}>{m.leave_anyway()}</Button>
		</div>
	</div>
{/snippet}

<Dialog.Root bind:open={() => isOpen, changeOpen}>
	<Dialog.Content
		aria-describedby={undefined}
		interactOutsideBehavior="ignore"
		onCloseAutoFocus={restoreFocus}
	>
		<Dialog.Title class="pr-8 text-lg leading-snug wrap-anywhere">{title}</Dialog.Title>
		{#if isLeaving}
			{@render leaving()}
		{/if}
		{#if isConfirmed && attempt}
			{@render result(attempt.password)}
		{:else}
			{@render question()}
		{/if}
	</Dialog.Content>
</Dialog.Root>
