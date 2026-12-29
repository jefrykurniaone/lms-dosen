<script lang="ts">
	import MoonIcon from '@lucide/svelte/icons/moon';
	import SunIcon from '@lucide/svelte/icons/sun';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { theme } from '#lib/theme.svelte.ts';

	const isDark = $derived(theme.current === 'dark');
	const label = $derived(isDark ? m.theme_use_light() : m.theme_use_dark());
</script>

<Button variant="ghost" size="icon" aria-label={label} title={label} onclick={() => theme.toggle()}>
	{#if isDark}
		<SunIcon />
	{:else}
		<MoonIcon />
	{/if}
</Button>
