<script lang="ts">
	import MoonIcon from '@lucide/svelte/icons/moon';
	import SunIcon from '@lucide/svelte/icons/sun';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { theme } from '#lib/theme.svelte.ts';

	type Props = { class?: string; hasText?: boolean };

	let { class: className, hasText = false }: Readonly<Props> = $props();

	const isDark = $derived(theme.current === 'dark');
	const label = $derived(isDark ? m.theme_use_light() : m.theme_use_dark());
	const iconOnlyLabel = $derived(hasText ? undefined : label);
</script>

<Button
	variant="ghost"
	size={hasText ? 'default' : 'icon'}
	class={className}
	aria-label={iconOnlyLabel}
	title={iconOnlyLabel}
	onclick={() => theme.toggle()}
>
	{#if hasText}
		<span class="flex-1">{label}</span>
	{/if}
	{#if isDark}
		<SunIcon />
	{:else}
		<MoonIcon />
	{/if}
</Button>
