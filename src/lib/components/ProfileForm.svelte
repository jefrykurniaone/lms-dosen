<script lang="ts">
	import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle';
	import { failureCode, saveLecturerTitles, type SessionUser } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import {
		displayName,
		isTitleTooLong,
		MAXIMUM_LECTURER_TITLE_LENGTH,
		tidyTitles
	} from '#lib/display-name.ts';
	import { m } from '#lib/paraglide/messages.js';

	type Props = { user: SessionUser; onsaved: (user: SessionUser) => void };

	let { user, onsaved }: Readonly<Props> = $props();

	const id = $props.id();
	const FAILURES: Record<string, () => string> = {
		unauthenticated: () => m.failure_session_ended(),
		network_error: () => m.failure_network()
	};

	let prefix = $derived(user.titlePrefix ?? '');
	let suffix = $derived(user.titleSuffix ?? '');
	let isPending = $state(false);
	let hasSubmitted = $state(false);
	let failure = $state('');
	let prefixInput = $state<HTMLInputElement | null>(null);
	let suffixInput = $state<HTMLInputElement | null>(null);

	const titles = $derived(tidyTitles(prefix, suffix));
	const prefixError = $derived(errorOf(titles.titlePrefix));
	const suffixError = $derived(errorOf(titles.titleSuffix));

	function errorOf(title: string | null): string {
		if (!hasSubmitted || !isTitleTooLong(title)) return '';
		return m.profile_too_long({ maximum: MAXIMUM_LECTURER_TITLE_LENGTH });
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (isPending) return;
		hasSubmitted = true;
		failure = '';
		if (isTitleTooLong(titles.titlePrefix)) return prefixInput?.focus();
		if (isTitleTooLong(titles.titleSuffix)) return suffixInput?.focus();

		isPending = true;
		try {
			onsaved(await saveLecturerTitles(titles));
		} catch (error) {
			failure = (FAILURES[failureCode(error)] ?? m.failure_unexpected)();
		} finally {
			isPending = false;
		}
	}
</script>

<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5">
	<dt class="text-muted-foreground">{m.profile_name_label()}</dt>
	<dd class="wrap-anywhere">{user.name}</dd>
	<dt class="text-muted-foreground">{m.profile_username_label()}</dt>
	<dd class="wrap-anywhere">{user.username}</dd>
</dl>
<p class="text-sm text-muted-foreground">{m.profile_identity_fixed()}</p>

<form novalidate onsubmit={submit} class="flex flex-col gap-4">
	<div role="alert" class="empty:hidden">
		{#if failure}
			<p class="rounded-md border border-destructive px-3 py-2 text-sm text-destructive">
				{failure}
			</p>
		{/if}
	</div>

	<div class="flex flex-col gap-2">
		<Label for="{id}-prefix">{m.profile_prefix_label()}</Label>
		<Input
			id="{id}-prefix"
			bind:ref={prefixInput}
			bind:value={prefix}
			autocomplete="honorific-prefix"
			aria-invalid={prefixError ? true : undefined}
			aria-describedby="{id}-prefix-error {id}-prefix-example"
		/>
		<p id="{id}-prefix-error" class="text-sm text-destructive empty:hidden">{prefixError}</p>
		<p id="{id}-prefix-example" class="text-sm text-muted-foreground">
			{m.profile_prefix_example()}
		</p>
	</div>

	<div class="flex flex-col gap-2">
		<Label for="{id}-suffix">{m.profile_suffix_label()}</Label>
		<Input
			id="{id}-suffix"
			bind:ref={suffixInput}
			bind:value={suffix}
			autocomplete="honorific-suffix"
			aria-invalid={suffixError ? true : undefined}
			aria-describedby="{id}-suffix-error {id}-suffix-example"
		/>
		<p id="{id}-suffix-error" class="text-sm text-destructive empty:hidden">{suffixError}</p>
		<p id="{id}-suffix-example" class="text-sm text-muted-foreground">
			{m.profile_suffix_example()}
		</p>
	</div>

	<div class="rounded-md border px-3 py-2">
		<p class="text-sm text-muted-foreground">{m.profile_preview_label()}</p>
		<p class="font-medium wrap-anywhere" data-testid="name-preview">
			{displayName({ name: user.name, ...titles })}
		</p>
	</div>

	<Button type="submit" aria-disabled={isPending} class="w-full aria-disabled:opacity-70">
		{#if isPending}
			<LoaderCircleIcon class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
			{m.action_saving()}
		{:else}
			{m.action_save()}
		{/if}
	</Button>
	<p role="status" class="sr-only">{isPending ? m.action_saving() : ''}</p>
</form>
