<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { failureCode, getSessionState, signOut } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';

	type Props = { name: string };

	let { name }: Readonly<Props> = $props();

	const UNTIL_CLOSED = { duration: Number.POSITIVE_INFINITY };
	const SIGN_OUT_TOAST_ID = 'sign-out-failed';

	const session = getSessionState();
	let isSigningOut = $state(false);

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
</script>

<span class="max-w-48 truncate px-2 text-sm text-muted-foreground">{name}</span>
<Button
	href={resolve('/password')}
	variant="ghost"
	aria-current={page.route.id === '/password' ? 'page' : undefined}
>
	{m.password_change()}
</Button>
<Button variant="ghost" aria-disabled={isSigningOut} onclick={leave}>{m.sign_out()}</Button>
