<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, setLocale } from '#lib/paraglide/runtime.js';

	let { class: className }: Readonly<{ class?: string }> = $props();

	const nextLocale = getLocale() === 'id' ? 'en' : 'id';
</script>

<Button variant="ghost" class={className} lang={nextLocale} onclick={() => setLocale(nextLocale)}>
	{m.locale_name({}, { locale: nextLocale })}
</Button>
