<script lang="ts">
	import { setContext, type Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import LecturerShell from '#lib/components/LecturerShell.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';

	type Status = 'loading' | 'ready' | 'missing' | 'failed';

	let { children }: Readonly<{ children: Snippet }> = $props();

	const session = getSessionState();
	const opened = $state<{ section: SectionView | null }>({ section: null });
	let status = $state<Status>('loading');

	const isAnswered = $derived(status === 'ready' || status === 'missing');
	const heading = $derived.by(() => {
		if (status === 'missing') return m.section_missing_heading();
		return opened.section ? labelOf(opened.section) : m.session_loading();
	});

	setContext('opened-section', opened);

	function labelOf({ course, program, name }: SectionView): string {
		return m.section_label({ course: course.name, program: program.name, name });
	}

	function statusFor(error: unknown): Status {
		const code = failureCode(error);
		if (code === 'unauthenticated') session.user = null;
		return code === 'section_not_found' ? 'missing' : 'failed';
	}

	async function load(sectionId: string) {
		const isCurrent = () => page.params.sectionId === sectionId;
		opened.section = null;
		status = 'loading';
		try {
			const { section } = await apiRequest<{ section: SectionView }>(`/api/sections/${sectionId}`);
			if (!isCurrent()) return;
			opened.section = section;
			status = 'ready';
		} catch (error) {
			if (isCurrent()) status = statusFor(error);
		}
	}

	function retry() {
		void load(String(page.params.sectionId));
	}

	$effect(() => {
		if (session.user) void load(String(page.params.sectionId));
		else void goto(resolve('/login'), { replace: true });
	});
</script>

<svelte:head>
	<title>{m.section_title({ name: heading })}</title>
</svelte:head>

{#snippet facts()}
	{#if opened.section}
		<h2 class="text-lg font-semibold">{m.section_details()}</h2>
		<dl class="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5">
			<dt class="text-muted-foreground">{m.course_label()}</dt>
			<dd class="wrap-anywhere">{opened.section.course.name}</dd>
			<dt class="text-muted-foreground">{m.program_label()}</dt>
			<dd class="wrap-anywhere">{opened.section.program.name}</dd>
			<dt class="text-muted-foreground">{m.term_heading()}</dt>
			<dd>
				{m.term_label({
					parity: opened.section.term.parity,
					startYear: opened.section.term.startYear,
					endYear: opened.section.term.startYear + 1
				})}
			</dd>
			<dt class="text-muted-foreground">{m.section_name_short()}</dt>
			<dd class="wrap-anywhere">{opened.section.name}</dd>
		</dl>
	{/if}
{/snippet}

{#snippet body()}
	{#if status === 'ready'}
		{@render children()}
	{:else if status === 'missing'}
		<p class="px-4 py-6 text-muted-foreground">{m.section_missing_description()}</p>
	{:else if status === 'failed'}
		<div role="alert" class="flex flex-col items-start gap-3 px-4 py-6">
			<p>{m.section_failed()}</p>
			<Button variant="outline" onclick={retry}>{m.action_retry()}</Button>
		</div>
	{:else}
		<p role="status" class="px-4 py-6 text-muted-foreground">{m.session_loading()}</p>
	{/if}
{/snippet}

{#if session.user}
	<p role="status" class="sr-only">{isAnswered ? heading : ''}</p>
{/if}

{#if session.user?.role === 'lecturer'}
	<LecturerShell {heading} details={opened.section ? facts : undefined}>
		{@render body()}
	</LecturerShell>
{:else if session.user}
	<div class="mx-auto w-full max-w-2xl py-10">
		<h1 class="px-4 text-2xl font-semibold tracking-tight wrap-anywhere">{heading}</h1>
		{@render body()}
		<div class="px-4 py-6">{@render facts()}</div>
	</div>
{/if}
