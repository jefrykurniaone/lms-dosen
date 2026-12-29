<script lang="ts">
	import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle';
	import type { Snippet } from 'svelte';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import {
		MINIMUM_PASSWORD_LENGTH,
		passwordProblem,
		type PasswordProblem
	} from '#lib/password-rules.ts';

	type Props = {
		username: string;
		submitLabel: string;
		pendingLabel: string;
		save: (password: string) => Promise<void>;
		describeFailure: (code: string) => string;
		children?: Snippet;
	};

	let { username, submitLabel, pendingLabel, save, describeFailure, children }: Readonly<Props> =
		$props();

	const id = $props.id();
	const PROBLEMS: Record<PasswordProblem, () => string> = {
		too_short: () => m.password_too_short({ minimum: MINIMUM_PASSWORD_LENGTH }),
		too_common: () => m.password_too_common(),
		same_as_username: () => m.password_same_as_username()
	};

	let password = $state('');
	let confirmation = $state('');
	let isPending = $state(false);
	let hasSubmitted = $state(false);
	let failure = $state('');
	let passwordInput = $state<HTMLInputElement | null>(null);
	let confirmationInput = $state<HTMLInputElement | null>(null);

	const problem = $derived(passwordProblem(password, username));
	const isMismatch = $derived(!problem && confirmation !== password);
	const passwordError = $derived(hasSubmitted && problem ? PROBLEMS[problem]() : '');
	const confirmationError = $derived(hasSubmitted && isMismatch ? m.password_mismatch() : '');
	const passwordDescription = $derived(
		passwordError ? `${id}-password-error ${id}-password-hint` : `${id}-password-hint`
	);

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		hasSubmitted = true;
		failure = '';
		if (problem) return passwordInput?.focus();
		if (isMismatch) return confirmationInput?.focus();

		isPending = true;
		try {
			await save(password);
		} catch (error) {
			failure = describeFailure(failureCode(error));
		} finally {
			isPending = false;
		}
	}
</script>

<form novalidate onsubmit={submit} class="flex flex-col gap-4">
	<div role="alert">
		{#if failure}
			<p class="rounded-md border border-destructive px-3 py-2 text-sm text-destructive">
				{failure}
			</p>
		{/if}
	</div>

	<div class="flex flex-col gap-2">
		<Label for="{id}-username">{m.login_username_label()}</Label>
		<Input id="{id}-username" value={username} name="username" autocomplete="username" readonly />
	</div>

	{@render children?.()}

	<div class="flex flex-col gap-2">
		<Label for="{id}-password">{m.password_new_label()}</Label>
		<Input
			id="{id}-password"
			bind:ref={passwordInput}
			bind:value={password}
			type="password"
			name="new-password"
			autocomplete="new-password"
			aria-invalid={passwordError ? true : undefined}
			aria-describedby={passwordDescription}
		/>
		{#if passwordError}
			<p id="{id}-password-error" class="text-sm text-destructive">{passwordError}</p>
		{/if}
		<p id="{id}-password-hint" class="text-sm text-muted-foreground">
			{m.password_hint({ minimum: MINIMUM_PASSWORD_LENGTH })}
		</p>
	</div>

	<div class="flex flex-col gap-2">
		<Label for="{id}-confirmation">{m.password_confirm_label()}</Label>
		<Input
			id="{id}-confirmation"
			bind:ref={confirmationInput}
			bind:value={confirmation}
			type="password"
			name="confirm-password"
			autocomplete="new-password"
			aria-invalid={confirmationError ? true : undefined}
			aria-describedby={confirmationError ? `${id}-confirmation-error` : undefined}
		/>
		{#if confirmationError}
			<p id="{id}-confirmation-error" class="text-sm text-destructive">{confirmationError}</p>
		{/if}
	</div>

	<Button type="submit" aria-disabled={isPending} class="w-full aria-disabled:opacity-70">
		{#if isPending}
			<LoaderCircleIcon class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
			{pendingLabel}
		{:else}
			{submitLabel}
		{/if}
	</Button>
	<p role="status" class="sr-only">{isPending ? pendingLabel : ''}</p>
</form>
