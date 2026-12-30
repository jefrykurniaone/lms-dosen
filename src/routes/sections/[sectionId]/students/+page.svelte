<script lang="ts">
	import { getContext } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import PasswordResetDialog from '#lib/components/PasswordResetDialog.svelte';
	import RemoveStudentDialog from '#lib/components/RemoveStudentDialog.svelte';
	import StudentAddForm from '#lib/components/StudentAddForm.svelte';
	import StudentImport from '#lib/components/StudentImport.svelte';
	import StudentTable from '#lib/components/StudentTable.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';
	import type { EnrollmentView } from '#lib/server/enrollments.ts';

	type Question = { enrollment: EnrollmentView };

	const id = $props.id();
	const HEADING_ID = `${id}-heading`;
	const REMOVED_HEADING_ID = `${id}-removed`;
	const ROW_ACTION = 'h-auto min-h-8 py-1 text-left whitespace-normal';
	const UNTIL_CLOSED = { duration: Number.POSITIVE_INFINITY };
	const FAILURES: Record<string, () => string> = {
		enrollment_not_found: () => m.student_gone(),
		network_error: () => m.failure_network(),
		unauthenticated: () => m.failure_session_ended()
	};

	const session = getSessionState();
	const opened = getContext<{ section: SectionView | null; readonly label: string }>(
		'opened-section'
	);
	const sectionId = String(page.params.sectionId);
	const address = `/api/sections/${sectionId}/enrollments`;

	let enrollments = $state<EnrollmentView[]>([]);
	let removed = $state<EnrollmentView[] | null>(null);
	let status = $state<'loading' | 'ready' | 'failed'>('loading');
	let failure = $state('');
	let isRemovedShown = $state(false);
	let isReactivating = $state(false);
	let resetting = $state<Question | null>(null);
	let removing = $state<Question | null>(null);
	let latestLoad = 0;

	const rows = $derived(rowsOf(enrollments));
	const removedRows = $derived(rowsOf(removed ?? []));

	function rowsOf(list: EnrollmentView[]) {
		return list.map(({ id: key, student: { studentNumber, name } }) => ({
			key,
			studentNumber,
			name
		}));
	}

	function questionAbout(key: string | number): Question | null {
		const enrollment = enrollments.find((candidate) => candidate.id === key);
		return enrollment ? { enrollment } : null;
	}

	async function fetchList(query = ''): Promise<EnrollmentView[]> {
		return (await apiRequest<{ enrollments: EnrollmentView[] }>(`${address}${query}`)).enrollments;
	}

	function reportLoad(error: unknown) {
		failure = (FAILURES[failureCode(error)] ?? m.students_failed)();
		if (status !== 'ready') {
			status = 'failed';
			return;
		}
		toast.error(failure, { ...UNTIL_CLOSED, id: 'students-failed' });
		if (removed === null) isRemovedShown = false;
	}

	async function load() {
		const turn = ++latestLoad;
		const gone = isRemovedShown ? fetchList('?status=removed') : Promise.resolve(null);
		try {
			const lists = await Promise.all([fetchList(), gone]);
			if (turn !== latestLoad) return;
			[enrollments, removed] = lists;
			status = 'ready';
		} catch (error) {
			if (turn === latestLoad) reportLoad(error);
		}
	}

	function retry() {
		status = 'loading';
		void load();
	}

	function toggleRemoved() {
		isRemovedShown = !isRemovedShown;
		removed = null;
		if (isRemovedShown) void load();
	}

	async function reactivate(key: string | number) {
		const enrollment = removed?.find((candidate) => candidate.id === key);
		if (isReactivating || !enrollment) return;
		isReactivating = true;
		try {
			await apiRequest(`${address}/${key}`, { method: 'PATCH', body: { status: 'active' } });
			toast.success(m.student_reactivated(enrollment.student));
			await load();
			document.getElementById(REMOVED_HEADING_ID)?.focus();
		} catch (error) {
			const message = (FAILURES[failureCode(error)] ?? m.failure_unexpected)();
			toast.error(message, { ...UNTIL_CLOSED, id: 'reactivate-failed' });
		} finally {
			isReactivating = false;
		}
	}

	if (session.user?.role === 'lecturer') void load();
	else void goto(resolve('/sections/[sectionId]', { sectionId }), { replace: true });
</script>

<svelte:head>
	<title>{m.students_title({ name: opened.label })}</title>
</svelte:head>

{#snippet activeActions(key: string | number, nameId: string)}
	<Button
		variant="outline"
		size="sm"
		class={ROW_ACTION}
		aria-describedby={nameId}
		onclick={() => (resetting = questionAbout(key))}
	>
		{m.student_reset()}
	</Button>
	<Button
		variant="outline"
		size="sm"
		class={ROW_ACTION}
		aria-describedby={nameId}
		onclick={() => (removing = questionAbout(key))}
	>
		{m.student_remove()}
	</Button>
{/snippet}

{#snippet removedActions(key: string | number, nameId: string)}
	<Button
		variant="outline"
		size="sm"
		class={ROW_ACTION}
		aria-describedby={nameId}
		onclick={() => reactivate(key)}
	>
		{m.student_reactivate()}
	</Button>
{/snippet}

{#snippet removedList()}
	<div class="px-4 py-3">
		<Button variant="outline" onclick={toggleRemoved}>
			{isRemovedShown ? m.students_removed_hide() : m.students_removed_show()}
		</Button>
	</div>
	{#if isRemovedShown}
		<h3 id={REMOVED_HEADING_ID} tabindex="-1" class="px-4 py-2 font-semibold">
			{m.students_removed_heading()}
		</h3>
		{#if removed === null}
			<p role="status" class="border-t px-4 py-6 text-muted-foreground">{m.session_loading()}</p>
		{:else if removedRows.length === 0}
			<p class="border-t px-4 py-6 text-muted-foreground">{m.students_removed_empty()}</p>
		{:else}
			<StudentTable
				caption={m.students_removed_heading()}
				rows={removedRows}
				actions={removedActions}
			/>
		{/if}
	{/if}
{/snippet}

{#if opened.section && session.user?.role === 'lecturer'}
	<section aria-labelledby={HEADING_ID}>
		<div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
			<h2 id={HEADING_ID} tabindex="-1" class="font-semibold">{m.students_heading()}</h2>
			<p role="status" class="flex-1 text-muted-foreground">
				{status === 'ready' ? m.students_count({ count: rows.length }) : ''}
			</p>
			<div class="flex flex-wrap gap-2">
				<StudentAddForm {sectionId} onenrolled={load} />
				<StudentImport section={opened.section} onenrolled={load} />
			</div>
		</div>
		{#if status === 'loading'}
			<p class="border-t px-4 py-6 text-muted-foreground">{m.session_loading()}</p>
		{:else if status === 'failed'}
			<div role="alert" class="flex flex-col items-start gap-3 border-t px-4 py-6">
				<p>{failure}</p>
				<Button variant="outline" onclick={retry}>{m.action_retry()}</Button>
			</div>
		{:else}
			{#if rows.length === 0}
				<p class="border-t px-4 py-6 text-muted-foreground">{m.students_empty()}</p>
			{:else}
				<StudentTable caption={m.students_heading()} {rows} actions={activeActions} />
			{/if}
			{@render removedList()}
		{/if}
		{#key resetting}
			{#if resetting}
				<PasswordResetDialog
					{sectionId}
					enrollment={resetting.enrollment}
					headingId={HEADING_ID}
					onstale={load}
				/>
			{/if}
		{/key}
		{#key removing}
			{#if removing}
				<RemoveStudentDialog
					{sectionId}
					enrollment={removing.enrollment}
					headingId={HEADING_ID}
					onchanged={load}
				/>
			{/if}
		{/key}
	</section>
{/if}
