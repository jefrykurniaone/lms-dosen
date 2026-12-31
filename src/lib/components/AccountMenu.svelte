<script module lang="ts">
	let isSigningOut = $state(false);
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { failureCode, getSessionState, signOut } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';

	type Props = {
		name: string;
		nameClass?: string;
		itemClass?: string;
		children?: Snippet;
		onfailureclosed?: () => void;
	};

	let {
		name,
		nameClass = 'max-w-48 px-2 wrap-anywhere lg:max-w-md',
		itemClass,
		children,
		onfailureclosed
	}: Readonly<Props> = $props();

	const UNTIL_CLOSED = { duration: Number.POSITIVE_INFINITY };
	const SIGN_OUT_TOAST_ID = 'sign-out-failed';

	const session = getSessionState();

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
			toast.error(m.sign_out_failed(), {
				...UNTIL_CLOSED,
				id: SIGN_OUT_TOAST_ID,
				onDismiss: onfailureclosed
			});
		} finally {
			isSigningOut = false;
		}
	}
</script>

<span class={['text-sm text-muted-foreground', nameClass]}>{name}</span>
{#if session.user?.role === 'lecturer'}
	<Button
		href={resolve('/profile')}
		variant="ghost"
		class={itemClass}
		aria-current={page.route.id === '/profile' ? 'page' : undefined}
	>
		{m.profile_heading()}
	</Button>
{/if}
<Button
	href={resolve('/password')}
	variant="ghost"
	class={itemClass}
	aria-current={page.route.id === '/password' ? 'page' : undefined}
>
	{m.password_change()}
</Button>
{@render children?.()}
<Button variant="ghost" class={itemClass} aria-disabled={isSigningOut} onclick={leave}>
	{m.sign_out()}
</Button>
