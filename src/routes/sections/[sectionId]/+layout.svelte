<script lang="ts">
	import { setContext, type Snippet } from 'svelte';
	import { goto, onNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import LecturerShell from '#lib/components/LecturerShell.svelte';
	import StudentShell from '#lib/components/StudentShell.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { displayName } from '#lib/display-name.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';

	type Status = 'loading' | 'ready' | 'missing' | 'failed';
	type SidePanel = { label: string; content: Snippet };
	type LastRead = { assignmentId: string; ownerId: string; address: string };
	type OpenedSection = {
		section: SectionView | null;
		readonly label: string;
		panel: SidePanel | null;
		lastRead: LastRead | null;
	};

	let { children }: Readonly<{ children: Snippet }> = $props();

	const PAGE_LINK =
		'-mb-px flex min-h-10 items-center border-b-2 border-transparent px-2.5 text-muted-foreground hover:text-foreground focus-visible:-outline-offset-2 aria-[current]:border-brand aria-[current]:font-medium aria-[current]:text-foreground';
	const VIEWER_ROUTE = '/sections/[sectionId]/files/[fileId]';
	const MATERIALS_ENTRY = {
		route: '/sections/[sectionId]',
		label: () => m.materials_heading()
	} as const;
	const ASSIGNMENTS_ENTRY = {
		route: '/sections/[sectionId]/assignments',
		label: () => m.assignments_heading()
	} as const;
	const SCORES_ENTRY = {
		route: '/sections/[sectionId]/scores',
		label: () => m.scores_heading()
	} as const;
	const STUDENTS_ENTRY = {
		route: '/sections/[sectionId]/students',
		label: () => m.students_heading()
	} as const;
	const SETTINGS_ENTRY = {
		route: '/sections/[sectionId]/settings',
		label: () => m.section_nav_settings()
	} as const;
	const LECTURER_MENU = [
		MATERIALS_ENTRY,
		ASSIGNMENTS_ENTRY,
		SCORES_ENTRY,
		STUDENTS_ENTRY,
		SETTINGS_ENTRY
	];
	const STUDENT_MENU = [MATERIALS_ENTRY, ASSIGNMENTS_ENTRY, SCORES_ENTRY];
	const ROUTES_WITH_SUBPAGES: string[] = [ASSIGNMENTS_ENTRY.route, SCORES_ENTRY.route];

	const session = getSessionState();
	const sectionId = $derived(String(page.params.sectionId));
	const userId = $derived(session.user?.id);
	let shown = $state<SectionView | null>(null);
	let status = $state<Status>('loading');
	let replacedPanel = $state.raw<SidePanel | null>(null);
	let latestLoad = 0;

	const opened: OpenedSection = {
		get section() {
			return shown;
		},
		set section(next) {
			if (!next || next.id === sectionId) shown = next;
		},
		get label() {
			return shown ? labelOf(shown) : '';
		},
		lastRead: null,
		get panel() {
			return replacedPanel;
		},
		set panel(next) {
			replacedPanel = next;
		}
	};

	const menu = $derived(session.user?.role === 'lecturer' ? LECTURER_MENU : STUDENT_MENU);
	const isAnswered = $derived(status === 'ready' || status === 'missing');
	const heading = $derived.by(() => {
		if (status === 'missing') return m.section_missing_heading();
		if (status === 'failed') return m.section_failed_heading();
		return opened.label || m.session_loading();
	});

	setContext('opened-section', opened);
	onNavigate(({ from, to }) => {
		const isSamePage =
			from?.route.id === to?.route.id && from?.params?.sectionId === to?.params?.sectionId;
		if (!isSamePage) replacedPanel = null;
	});

	function labelOf({ course, program, name }: SectionView): string {
		return m.section_label({ course: course.name, program: program.name, name });
	}

	function statusFor(error: unknown): Status {
		const code = failureCode(error);
		if (code === 'unauthenticated') session.user = null;
		return code === 'section_not_found' ? 'missing' : 'failed';
	}

	function viewerOrigin(): string {
		const isFromAssignment = page.url.searchParams.has('assignment');
		return isFromAssignment ? ASSIGNMENTS_ENTRY.route : MATERIALS_ENTRY.route;
	}

	function currentOf(route: string): 'page' | 'true' | undefined {
		if (page.route.id === route) return 'page';
		if (page.route.id === VIEWER_ROUTE) return route === viewerOrigin() ? 'true' : undefined;
		const isSubpage =
			ROUTES_WITH_SUBPAGES.includes(route) && page.route.id?.startsWith(`${route}/`);
		return isSubpage ? 'true' : undefined;
	}

	async function load(requested: string) {
		const turn = ++latestLoad;
		shown = null;
		status = 'loading';
		try {
			const { section } = await apiRequest<{ section: SectionView }>(`/api/sections/${requested}`);
			if (turn !== latestLoad) return;
			shown = section;
			status = 'ready';
		} catch (error) {
			if (turn === latestLoad) status = statusFor(error);
		}
	}

	function retry() {
		void load(sectionId);
	}

	$effect.pre(() => {
		if (userId) void load(sectionId);
	});

	$effect(() => {
		if (!userId) void goto(resolve('/login'), { replace: true });
	});
</script>

<svelte:head>
	{#if status !== 'ready'}
		<title>{m.section_title({ name: heading })}</title>
	{/if}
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
			{#if session.user?.role === 'student'}
				<dt class="text-muted-foreground">{m.profile_lecturer_label()}</dt>
				<dd class="wrap-anywhere">{displayName(opened.section.lecturer)}</dd>
			{/if}
		</dl>
	{/if}
{/snippet}

{#snippet pages(sectionId: string)}
	<nav aria-label={m.section_nav()} class="flex flex-wrap gap-1 border-b px-2">
		{#each menu as entry (entry.route)}
			<a
				href={resolve(entry.route, { sectionId })}
				aria-current={currentOf(entry.route)}
				class={PAGE_LINK}
			>
				{entry.label()}
			</a>
		{/each}
	</nav>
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
	<LecturerShell
		{heading}
		details={opened.section ? (opened.panel?.content ?? facts) : undefined}
		detailsLabel={opened.panel?.label}
	>
		{#if opened.section}
			{@render pages(opened.section.id)}
		{/if}
		{@render body()}
	</LecturerShell>
{:else if session.user}
	<StudentShell {heading} isWide={page.route.id === VIEWER_ROUTE}>
		{#if opened.section}
			{@render pages(opened.section.id)}
		{/if}
		{@render body()}
		<div class="px-4">{@render facts()}</div>
	</StudentShell>
{/if}
