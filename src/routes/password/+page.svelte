<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { getSessionState, type SessionUser } from '#lib/auth-client.ts';
	import PasswordChangeForm from '#lib/components/PasswordChangeForm.svelte';
	import StudentShell from '#lib/components/StudentShell.svelte';
	import { m } from '#lib/paraglide/messages.js';

	const session = getSessionState();

	async function enter(user: SessionUser) {
		session.user = user;
		toast.success(m.password_changed());
		await goto(resolve('/'), { replace: true });
	}

	$effect(() => {
		if (!session.user) void goto(resolve('/login'), { replace: true });
	});
</script>

<svelte:head>
	<title>{m.password_change_title()}</title>
</svelte:head>

{#if session.user}
	<StudentShell heading={m.password_change()}>
		<div class="flex flex-col gap-4 px-4">
			{#if session.user.mustChangePassword}
				<p class="font-medium">{m.password_change_required()}</p>
			{/if}
			<p class="text-muted-foreground">{m.password_change_description()}</p>
			<PasswordChangeForm username={session.user.username} onchanged={enter} />
		</div>
	</StudentShell>
{/if}
