<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, setLocale } from '#lib/paraglide/runtime.js';

	let { class: className }: Readonly<{ class?: string }> = $props();

	const nextLocale = getLocale() === 'id' ? 'en' : 'id';

	function switchLocale() {
		const attempt = new AbortController();
		const { signal } = attempt;
		const store = () => void setLocale(nextLocale, { reload: false });
		const forget = () => attempt.abort();
		const forgetAtNextUnload = () =>
			addEventListener('beforeunload', forget, { once: true, signal });
		addEventListener('pagehide', store, { once: true, signal });
		addEventListener('beforeunload', forgetAtNextUnload, { once: true, signal });
		location.reload();
	}
</script>

<Button variant="ghost" class={className} lang={nextLocale} onclick={switchLocale}>
	{m.locale_name({}, { locale: nextLocale })}
</Button>
