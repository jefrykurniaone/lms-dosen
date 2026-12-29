<script lang="ts">
	import { ApiRequestError } from '#lib/api-client.ts';
	import { changePassword, type SessionUser } from '#lib/auth-client.ts';
	import NewPasswordForm from '#lib/components/NewPasswordForm.svelte';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import { m } from '#lib/paraglide/messages.js';

	type Props = { username: string; onchanged: (user: SessionUser) => Promise<void> };

	let { username, onchanged }: Readonly<Props> = $props();

	const id = $props.id();
	const INCORRECT = 'current_password_incorrect';
	const FAILURES: Record<string, () => string> = {
		[INCORRECT]: () => m.password_current_incorrect(),
		password_unchanged: () => m.password_unchanged(),
		unauthenticated: () => m.failure_session_ended(),
		network_error: () => m.failure_network()
	};

	let currentPassword = $state('');
	let currentError = $state('');
	let currentInput = $state<HTMLInputElement | null>(null);

	function describeFailure(code: string): string {
		return (FAILURES[code] ?? m.failure_unexpected)();
	}

	function retypeCurrentPassword() {
		currentPassword = '';
		currentInput?.focus();
	}

	async function save(password: string) {
		currentError = currentPassword === '' ? m.password_current_required() : '';
		if (currentError) return currentInput?.focus();
		try {
			await onchanged(await changePassword(username, currentPassword, password));
		} catch (error) {
			if (error instanceof ApiRequestError && error.code === INCORRECT) retypeCurrentPassword();
			throw error;
		}
	}
</script>

<NewPasswordForm
	{username}
	submitLabel={m.password_save()}
	pendingLabel={m.password_saving()}
	{save}
	{describeFailure}
>
	<div class="flex flex-col gap-2">
		<Label for="{id}-current">{m.password_current_label()}</Label>
		<Input
			id="{id}-current"
			bind:ref={currentInput}
			bind:value={currentPassword}
			type="password"
			name="current-password"
			autocomplete="current-password"
			aria-invalid={currentError ? true : undefined}
			aria-describedby={currentError ? `${id}-current-error` : undefined}
		/>
		{#if currentError}
			<p id="{id}-current-error" class="text-sm text-destructive">{currentError}</p>
		{/if}
	</div>
</NewPasswordForm>
