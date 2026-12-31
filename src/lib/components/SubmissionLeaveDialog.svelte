<script lang="ts">
	import { beforeNavigate, goto, type BeforeNavigate } from '$app/navigation';
	import { getSessionState } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { m } from '#lib/paraglide/messages.js';

	type Props = { isAtRisk: boolean };

	let { isAtRisk }: Readonly<Props> = $props();

	const id = $props.id();
	const stayId = `${id}-stay`;
	const session = getSessionState();

	let resume = $state.raw<(() => void) | null>(null);
	let isLeaving = false;
	let returnTo: Element | null = null;

	function resumeOf(navigation: BeforeNavigate): () => void {
		if (navigation.type === 'popstate') {
			const { delta } = navigation;
			return () => history.go(delta);
		}
		const url = navigation.to!.url;
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		return () => void goto(url);
	}

	function stay() {
		resume = null;
	}

	function leave() {
		const proceed = resume;
		isLeaving = true;
		resume = null;
		proceed?.();
	}

	function focusStay(event: Event) {
		event.preventDefault();
		document.getElementById(stayId)?.focus();
	}

	function restoreFocus(event: Event) {
		event.preventDefault();
		if (returnTo instanceof HTMLElement) returnTo.focus();
	}

	beforeNavigate((navigation) => {
		if (isLeaving || !isAtRisk || !session.user) return;
		navigation.cancel();
		if (navigation.type === 'leave') return;
		if (resume === null) returnTo = document.activeElement;
		resume = resumeOf(navigation);
	});
</script>

<Dialog.Root bind:open={() => resume !== null, (shouldOpen) => !shouldOpen && stay()}>
	<Dialog.Content onOpenAutoFocus={focusStay} onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug">{m.submissions_leave_title()}</Dialog.Title>
		<Dialog.Description>{m.submissions_leave_body()}</Dialog.Description>
		<div class="flex flex-wrap justify-end gap-2">
			<Button id={stayId} variant="outline" onclick={stay}>{m.submissions_leave_stay()}</Button>
			<Button variant="destructive" onclick={leave}>{m.submissions_leave_go()}</Button>
		</div>
	</Dialog.Content>
</Dialog.Root>
