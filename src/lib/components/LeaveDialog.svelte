<script lang="ts">
	import { afterNavigate, beforeNavigate, goto, type BeforeNavigate } from '$app/navigation';
	import { getSessionState } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';

	type Props = {
		isAtRisk: boolean;
		title: string;
		body: string;
		stayLabel: string;
		leaveLabel: string;
		shouldLeaveOnceSafe?: boolean;
	};

	let {
		isAtRisk,
		title,
		body,
		stayLabel,
		leaveLabel,
		shouldLeaveOnceSafe = false
	}: Readonly<Props> = $props();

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

	$effect(() => {
		if (shouldLeaveOnceSafe && !isAtRisk && resume) leave();
	});

	beforeNavigate((navigation) => {
		if (isLeaving || !isAtRisk || !session.user) return;
		navigation.cancel();
		if (navigation.type === 'leave') return;
		if (resume === null) returnTo = document.activeElement;
		resume = resumeOf(navigation);
	});

	afterNavigate(() => {
		isLeaving = false;
	});
</script>

<Dialog.Root bind:open={() => resume !== null, (shouldOpen) => !shouldOpen && stay()}>
	<Dialog.Content onOpenAutoFocus={focusStay} onCloseAutoFocus={restoreFocus}>
		<Dialog.Title class="pr-8 text-lg leading-snug">{title}</Dialog.Title>
		<Dialog.Description>{body}</Dialog.Description>
		<div class="flex flex-wrap justify-end gap-2">
			<Button id={stayId} variant="outline" onclick={stay}>{stayLabel}</Button>
			<Button variant="destructive" onclick={leave}>{leaveLabel}</Button>
		</div>
	</Dialog.Content>
</Dialog.Root>
