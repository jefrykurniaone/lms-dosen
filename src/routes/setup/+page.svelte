<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { readSetupLink, redeemSetupLink, type SetupLink } from '#lib/auth-client.ts';
	import NewPasswordForm from '#lib/components/NewPasswordForm.svelte';
	import { m } from '#lib/paraglide/messages.js';

	const FAILURES: Record<string, () => string> = {
		setup_link_invalid: () => m.setup_link_rejected(),
		network_error: () => m.failure_network()
	};

	const link = $derived(readSetupLink(page.url.hash));

	function describeFailure(code: string): string {
		return (FAILURES[code] ?? m.failure_unexpected)();
	}

	async function save({ token, username }: SetupLink, password: string) {
		await redeemSetupLink({ token, username }, password);
		toast.success(m.setup_done());
		await goto(resolve('/login'), { replace: true, state: { username } });
	}
</script>

<svelte:head>
	<title>{m.setup_title()}</title>
</svelte:head>

<div class="mx-auto w-full max-w-sm px-4 py-10">
	<h1 class="text-3xl font-semibold tracking-tight">{m.setup_heading()}</h1>
	{#if link}
		<p class="mt-3 mb-6 text-muted-foreground">{m.setup_description()}</p>
		<NewPasswordForm
			username={link.username}
			submitLabel={m.password_save()}
			pendingLabel={m.password_saving()}
			save={(password: string) => save(link, password)}
			{describeFailure}
		/>
	{:else}
		<p class="mt-3 text-muted-foreground">{m.setup_link_incomplete()}</p>
		<a
			href={resolve('/login')}
			class="mt-6 inline-block py-1 text-brand underline underline-offset-4"
		>
			{m.setup_to_login()}
		</a>
	{/if}
</div>
