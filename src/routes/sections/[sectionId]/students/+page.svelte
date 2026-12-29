<script lang="ts">
	import { getContext } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import StudentAddForm from '#lib/components/StudentAddForm.svelte';
	import StudentImport from '#lib/components/StudentImport.svelte';
	import StudentTable from '#lib/components/StudentTable.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';
	import type { EnrollmentView } from '#lib/server/enrollments.ts';

	const id = $props.id();
	const UNTIL_CLOSED = { duration: Number.POSITIVE_INFINITY };
	const FAILURES: Record<string, () => string> = {
		network_error: () => m.failure_network(),
		unauthenticated: () => m.failure_session_ended()
	};

	const session = getSessionState();
	const opened = getContext<{ section: SectionView | null }>('opened-section');
	const sectionId = String(page.params.sectionId);

	let enrollments = $state<EnrollmentView[]>([]);
	let status = $state<'loading' | 'ready' | 'failed'>('loading');
	let failure = $state('');

	const rows = $derived(
		enrollments.map(({ id: key, student: { studentNumber, name } }) => ({
			key,
			studentNumber,
			name
		}))
	);

	async function load() {
		try {
			({ enrollments } = await apiRequest<{ enrollments: EnrollmentView[] }>(
				`/api/sections/${sectionId}/enrollments`
			));
			status = 'ready';
		} catch (error) {
			failure = (FAILURES[failureCode(error)] ?? m.students_failed)();
			if (status === 'ready') toast.error(failure, UNTIL_CLOSED);
			else status = 'failed';
		}
	}

	function retry() {
		status = 'loading';
		void load();
	}

	if (session.user?.role === 'lecturer') void load();
	else void goto(resolve('/sections/[sectionId]', { sectionId }), { replace: true });
</script>

{#if opened.section && session.user?.role === 'lecturer'}
	<section aria-labelledby="{id}-heading">
		<div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
			<h2 id="{id}-heading" class="font-semibold">{m.students_heading()}</h2>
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
		{:else if rows.length === 0}
			<p class="border-t px-4 py-6 text-muted-foreground">{m.students_empty()}</p>
		{:else}
			<StudentTable caption={m.students_heading()} {rows} />
		{/if}
	</section>
{/if}
