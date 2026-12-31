<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { getSessionState, type SessionUser } from '#lib/auth-client.ts';
	import ProfileForm from '#lib/components/ProfileForm.svelte';
	import StudentShell from '#lib/components/StudentShell.svelte';
	import { m } from '#lib/paraglide/messages.js';

	const session = getSessionState();

	function show(user: SessionUser) {
		session.user = user;
		toast.success(m.profile_saved());
	}

	$effect(() => {
		if (session.user?.role === 'lecturer') return;
		void goto(resolve(session.user ? '/' : '/login'), { replace: true });
	});
</script>

<svelte:head>
	<title>{m.profile_title()}</title>
</svelte:head>

{#if session.user?.role === 'lecturer'}
	<StudentShell heading={m.profile_heading()}>
		<div class="flex flex-col gap-4 px-4">
			<ProfileForm user={session.user} onsaved={show} />
		</div>
	</StudentShell>
{/if}
