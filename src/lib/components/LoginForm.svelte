<script lang="ts">
	import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle';
	import { failureCode, signIn, type SessionUser } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';

	type Props = { username?: string; onsignedin: (user: SessionUser) => void };

	let { username = $bindable(''), onsignedin }: Readonly<Props> = $props();

	const id = $props.id();
	const FAILURES: Record<string, () => string> = {
		invalid_credentials: () => m.login_failed(),
		network_error: () => m.failure_network()
	};

	let password = $state('');
	let isPending = $state(false);
	let hasSubmitted = $state(false);
	let failure = $state('');
	let usernameInput = $state<HTMLInputElement | null>(null);
	let passwordInput = $state<HTMLInputElement | null>(null);

	const isUsernameMissing = $derived(username.trim() === '');
	const usernameError = $derived(
		hasSubmitted && isUsernameMissing ? m.login_username_required() : ''
	);
	const passwordError = $derived(
		hasSubmitted && password === '' ? m.login_password_required() : ''
	);
	const usernameDescription = $derived(
		usernameError ? `${id}-username-error ${id}-username-hint` : `${id}-username-hint`
	);

	function focusFirstEmptyField() {
		const field = isUsernameMissing ? usernameInput : passwordInput;
		field?.focus();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		hasSubmitted = true;
		failure = '';
		if (isUsernameMissing || password === '') return focusFirstEmptyField();

		isPending = true;
		try {
			onsignedin(await signIn(username, password));
		} catch (error) {
			failure = (FAILURES[failureCode(error)] ?? m.failure_unexpected)();
			password = '';
			hasSubmitted = false;
			passwordInput?.focus();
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
		<Input
			id="{id}-username"
			bind:ref={usernameInput}
			bind:value={username}
			name="username"
			autocomplete="username"
			autocapitalize="none"
			autocorrect="off"
			spellcheck={false}
			aria-invalid={usernameError ? true : undefined}
			aria-describedby={usernameDescription}
		/>
		{#if usernameError}
			<p id="{id}-username-error" class="text-sm text-destructive">{usernameError}</p>
		{/if}
		<p id="{id}-username-hint" class="text-sm text-muted-foreground">
			{m.login_username_hint()}
		</p>
	</div>

	<div class="flex flex-col gap-2">
		<Label for="{id}-password">{m.login_password_label()}</Label>
		<Input
			id="{id}-password"
			bind:ref={passwordInput}
			bind:value={password}
			type="password"
			name="password"
			autocomplete="current-password"
			aria-invalid={passwordError ? true : undefined}
			aria-describedby={passwordError ? `${id}-password-error` : undefined}
		/>
		{#if passwordError}
			<p id="{id}-password-error" class="text-sm text-destructive">{passwordError}</p>
		{/if}
	</div>

	<Button type="submit" aria-disabled={isPending} class="w-full aria-disabled:opacity-70">
		{#if isPending}
			<LoaderCircleIcon class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
			{m.login_pending()}
		{:else}
			{m.login_submit()}
		{/if}
	</Button>
	<p role="status" class="sr-only">{isPending ? m.login_pending() : ''}</p>
</form>
