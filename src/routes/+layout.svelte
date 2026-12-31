<script lang="ts">
	import type { Snippet } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { afterNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import {
		failureCode,
		fetchSessionUser,
		setSessionState,
		type SessionState
	} from '#lib/auth-client.ts';
	import AccountMenu from '#lib/components/AccountMenu.svelte';
	import HeaderMenu from '#lib/components/HeaderMenu.svelte';
	import LocaleToggle from '#lib/components/LocaleToggle.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import { Toaster } from '#lib/components/ui/sonner/index.ts';
	import { displayName } from '#lib/display-name.ts';
	import { IsMobile } from '#lib/hooks/is-mobile.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import '../app.css';

	const UNTIL_CLOSED = { duration: Number.POSITIVE_INFINITY };
	const SESSION_TOAST_ID = 'session-unavailable';

	let { children }: Readonly<{ children: Snippet }> = $props();

	const session = $state<SessionState>({ user: null });
	let isSessionKnown = $state(false);
	let isMenuOpen = $state(false);
	let content = $state<HTMLElement>();

	const phone = new IsMobile();

	const isHeldBack = $derived(
		session.user?.mustChangePassword === true && page.route.id !== '/password'
	);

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

	$effect(() => {
		if (isHeldBack) void goto(resolve('/password'), { replace: true });
	});

	$effect(() => {
		if (!phone.current) isMenuOpen = false;
	});

	afterNavigate(() => {
		if (!isMenuOpen) return;
		isMenuOpen = false;
		if (!session.user) content?.focus();
	});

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
				{#if session.user && phone.current}
					<HeaderMenu name={displayName(session.user)} bind:isOpen={isMenuOpen} />
				{:else}
					{#if session.user}
						<AccountMenu name={displayName(session.user)} />
					{/if}
					<LocaleToggle />
					<ThemeToggle />
				{/if}
			</div>
		</div>
	</header>

	<main bind:this={content} id="content" tabindex="-1" class="flex flex-1 flex-col outline-none">
		{#if isSessionKnown && !isHeldBack}
			{@render children()}
		{:else}
			<p role="status" class="px-4 py-10 text-center text-muted-foreground">
				{m.session_loading()}
			</p>
		{/if}
	</main>
</div>

<div class={['contents', isMenuOpen && 'pointer-events-auto']}>
	<Toaster />
</div>
