<script lang="ts">
	import type { Snippet } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		failureCode,
		fetchSessionUser,
		setSessionState,
		signOut,
		type SessionState
	} from '#lib/auth-client.ts';
	import LocaleToggle from '#lib/components/LocaleToggle.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Toaster } from '#lib/components/ui/sonner/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import '../app.css';

	const UNTIL_CLOSED = { duration: Number.POSITIVE_INFINITY };
	const SESSION_TOAST_ID = 'session-unavailable';
	const SIGN_OUT_TOAST_ID = 'sign-out-failed';

	let { children }: Readonly<{ children: Snippet }> = $props();

	const session = $state<SessionState>({ user: null });
	let isSessionKnown = $state(false);
	let isSigningOut = $state(false);

	setSessionState(session);
	document.documentElement.lang = getLocale();

	async function loadSession() {
		try {
			session.user = await fetchSessionUser();
		} catch (error) {
			failureCode(error);
			toast.error(m.session_unavailable(), { ...UNTIL_CLOSED, id: SESSION_TOAST_ID });
		} finally {
			isSessionKnown = true;
		}
	}

	async function leave() {
		if (isSigningOut) return;
		isSigningOut = true;
		try {
			await signOut();
			toast.dismiss(SIGN_OUT_TOAST_ID);
			session.user = null;
			await goto(resolve('/login'));
		} catch (error) {
			failureCode(error);
			toast.error(m.sign_out_failed(), { ...UNTIL_CLOSED, id: SIGN_OUT_TOAST_ID });
		} finally {
			isSigningOut = false;
		}
	}

	void loadSession();
</script>

<a
	href="#content"
	class="sr-only z-50 rounded-md bg-card text-brand focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:px-4 focus:py-2"
>
	{m.skip_to_content()}
</a>

<div class="flex min-h-dvh flex-col">
	<header class="border-b bg-card">
		<div class="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
			<a href={resolve('/')} class="rounded-md px-1 py-1 text-lg font-bold">{m.app_name()}</a>
			<div class="flex min-w-0 flex-wrap items-center justify-end gap-1">
				{#if session.user}
					<span class="max-w-48 truncate px-2 text-sm text-muted-foreground">
						{session.user.name}
					</span>
					<Button variant="ghost" aria-disabled={isSigningOut} onclick={leave}>
						{m.sign_out()}
					</Button>
				{/if}
				<LocaleToggle />
				<ThemeToggle />
			</div>
		</div>
	</header>

	<main id="content" tabindex="-1" class="flex flex-1 flex-col outline-none">
		{#if isSessionKnown}
			{@render children()}
		{:else}
			<p role="status" class="px-4 py-10 text-center text-muted-foreground">
				{m.session_loading()}
			</p>
		{/if}
	</main>
</div>

<Toaster />
