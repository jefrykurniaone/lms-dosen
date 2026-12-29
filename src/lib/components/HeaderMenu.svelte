<script lang="ts">
	import MenuIcon from '@lucide/svelte/icons/menu';
	import XIcon from '@lucide/svelte/icons/x';
	import AccountMenu from '#lib/components/AccountMenu.svelte';
	import LocaleToggle from '#lib/components/LocaleToggle.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Sheet from '#lib/components/ui/sheet/index.ts';
	import { m } from '#lib/paraglide/messages.js';

	type Props = { name: string; isOpen: boolean };

	let { name, isOpen = $bindable() }: Readonly<Props> = $props();

	const ITEM =
		'h-auto min-h-11 w-full justify-start px-2.5 py-2 text-left whitespace-normal aria-[current=page]:border-border aria-[current=page]:bg-card aria-[current=page]:font-semibold';

	let panel = $state<HTMLElement | null>(null);

	function isOnToast(target: EventTarget | null): boolean {
		return target instanceof Element && target.closest('[data-sonner-toaster]') !== null;
	}

	function keepOpenOverToast(event: Event) {
		if (isOnToast(event.target)) event.preventDefault();
	}

	function letToastTakeFocus(event: Event) {
		if (isOpen && isOnToast(event.target)) event.stopPropagation();
	}
</script>

<svelte:window onfocusincapture={letToastTakeFocus} />

<Sheet.Root bind:open={isOpen}>
	<Sheet.Trigger>
		{#snippet child({ props })}
			<Button
				{...props}
				variant="ghost"
				size="icon"
				class="-my-1 -mr-2 size-11"
				aria-label={m.header_menu()}
			>
				<MenuIcon class="size-5" />
			</Button>
		{/snippet}
	</Sheet.Trigger>
	<Sheet.Content
		bind:ref={panel}
		class="gap-0 bg-background"
		showCloseButton={false}
		aria-describedby={undefined}
		onInteractOutside={keepOpenOverToast}
	>
		<Sheet.Header class="flex-row items-center justify-between border-b py-2 pr-2">
			<Sheet.Title>{m.header_menu()}</Sheet.Title>
			<Sheet.Close>
				{#snippet child({ props })}
					<Button {...props} variant="ghost" size="icon" class="size-11" aria-label={m.ui_close()}>
						<XIcon />
					</Button>
				{/snippet}
			</Sheet.Close>
		</Sheet.Header>
		<div class="flex flex-col gap-0.5 p-2.5">
			<AccountMenu
				{name}
				nameClass="px-2.5 py-2 wrap-anywhere"
				itemClass={ITEM}
				onfailureclosed={() => panel?.focus()}
			>
				<LocaleToggle class={ITEM} />
				<ThemeToggle class={ITEM} hasText />
				<hr class="my-1" />
			</AccountMenu>
		</div>
	</Sheet.Content>
</Sheet.Root>
