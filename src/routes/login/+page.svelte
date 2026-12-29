<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getSessionState, type SessionUser } from '#lib/auth-client.ts';
	import LoginForm from '#lib/components/LoginForm.svelte';
	import { m } from '#lib/paraglide/messages.js';

	const session = getSessionState();

	function enter(user: SessionUser) {
		session.user = user;
	}

	$effect(() => {
		if (session.user) void goto(resolve('/'), { replace: true });
	});
</script>

<svelte:head>
	<title>{m.login_title()}</title>
</svelte:head>

<div class="mx-auto w-full max-w-sm px-4 py-10">
	<h1 class="text-3xl font-semibold tracking-tight">{m.home_heading()}</h1>
	<p class="mt-3 mb-6 text-muted-foreground">{m.login_description()}</p>
	<LoginForm username={page.state.username ?? ''} onsignedin={enter} />
</div>
