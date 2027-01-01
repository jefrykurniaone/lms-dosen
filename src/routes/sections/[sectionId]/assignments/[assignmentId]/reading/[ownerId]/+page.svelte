<script lang="ts">
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import { getContext, tick, untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { beforeNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import LeaveDialog from '#lib/components/LeaveDialog.svelte';
	import ReadingPanel from '#lib/components/ReadingPanel.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import {
		keyOf,
		ScoreQueue,
		shownScoreOf,
		type QueuedScore,
		type QueuedScores,
		type RefusedScore
	} from '#lib/scoring/score-queue.ts';
	import {
		columnsOf,
		namesOf,
		sheetOf,
		withSaved,
		type SavedScore,
		type ScoreSheet,
		type ScoreTarget
	} from '#lib/scoring/score-sheet.ts';
	import { formatHundredths, type ParsedHundredths } from '#lib/scoring/score-text.ts';
	import type { AssignmentView } from '#lib/server/assignments.ts';
	import type { SectionScores } from '#lib/server/section-scores.ts';
	import type { StatusList, StatusRow, SubmissionStatus } from '#lib/server/submission-status.ts';

	type Opened = {
		readonly label: string;
		lastRead: { assignmentId: string; ownerId: string; address: string } | null;
	};

	const STATUSES: SubmissionStatus[] = ['submitted', 'late', 'missing'];
	const opened = getContext<Opened>('opened-section');
	const session = getSessionState();
	const id = $props.id();
	const inputId = `${id}-score`;

	let assignment = $state.raw<AssignmentView | null>(null);
	let rows = $state.raw<StatusRow[]>([]);
	let sheet = $state.raw<ScoreSheet | null>(null);
	let status = $state<'loading' | 'ready' | 'missing' | 'failed'>('loading');
	let queued = $state.raw<QueuedScores>(new Map());
	let outcome = $state.raw<QueuedScore | null>(null);
	let draft = $state.raw<ParsedHundredths | null>(null);
	let navigations = 0;
	let loads = 0;

	const sectionId = $derived(String(page.params.sectionId));
	const assignmentId = $derived(String(page.params.assignmentId));
	const ownerId = $derived(String(page.params.ownerId));
	const wanted = $derived(STATUSES.find((other) => other === page.url.searchParams.get('status')));
	const query = $derived(wanted ? (`?status=${wanted}` as const) : '');
	const isLecturer = $derived(session.user?.role === 'lecturer');
	const base = $derived(`/api/sections/${sectionId}`);
	const queue = $derived(queueFor(sectionId));

	const position = $derived(rows.findIndex(({ owner }) => owner.id === ownerId));
	const row = $derived(rows[position]);
	const previous = $derived(rows.slice(0, position).findLast(isShown));
	const next = $derived(rows.slice(position + 1).find(isShown));
	const assessment = $derived(
		sheet ? columnsOf(sheet).find((column) => column.assignmentId === assignmentId) : undefined
	);
	const score = $derived(
		sheet && row && assessment ? shownScoreOf(sheet, queued, targetFor(row, assessment.id)) : null
	);
	const listAddress = $derived(
		resolve(`/sections/[sectionId]/assignments/[assignmentId]${query}#owner-${ownerId}`, {
			sectionId,
			assignmentId
		})
	);

	function isShown({ status: sent }: StatusRow): boolean {
		return !wanted || sent === wanted;
	}

	function queueFor(queuedId: string): ScoreQueue {
		return new ScoreQueue({
			sectionId: queuedId,
			sheet: () => sheet,
			onchange: (latest) => (queued = latest),
			onsaved: showSaved,
			onfailed: (failed) => (outcome = failed),
			onrefused: (refused) => void explainRefusal(refused)
		});
	}

	function targetFor({ owner }: StatusRow, assessmentId: string): ScoreTarget {
		if (owner.kind === 'group') return { kind: 'group', assessmentId, groupId: owner.id };
		return { kind: 'student', assessmentId, studentId: owner.id, groupId: null };
	}

	function showSaved(saved: SavedScore) {
		const { target, value } = saved;
		const savedId = target.kind === 'group' ? target.groupId : target.studentId;
		sheet = sheet && withSaved(sheet, saved);
		rows = rows.map((other) =>
			other.owner.id === savedId ? { ...other, isChangedAfterGrading: false } : other
		);
		outcome = { target, value, failure: null };
	}

	async function explainRefusal({ target, value }: RefusedScore) {
		const names = (sheet && namesOf(sheet, target)) ?? {
			owner: m.scores_unknown_owner(),
			assessment: m.scores_unknown_assessment()
		};
		const text = value === null ? m.scores_empty_value() : formatHundredths(value, getLocale());
		await load();
		const message = m.scores_target_gone({ ...names, value: text });
		toast.error(message, { duration: Number.POSITIVE_INFINITY, id: keyOf(target) });
	}

	async function fetchReading() {
		const path = `${base}/assignments/${assignmentId}`;
		return Promise.all([
			apiRequest<{ assignment: AssignmentView }>(path),
			apiRequest<StatusList>(`${path}/submissions`),
			queue.read(async () => sheetOf(await apiRequest<SectionScores>(`${base}/scores`)))
		]);
	}

	function fail(error: unknown) {
		const code = failureCode(error);
		if (code === 'unauthenticated' && queued.size === 0) session.user = null;
		status = code === 'assignment_not_found' ? 'missing' : 'failed';
	}

	async function load() {
		loads += 1;
		const turn = loads;
		try {
			const [answer, list, latest] = await fetchReading();
			if (turn !== loads) return;
			assignment = answer.assignment;
			rows = list.submissions;
			sheet = latest;
			status = 'ready';
		} catch (error) {
			if (turn === loads) fail(error);
		}
	}

	function start() {
		status = 'loading';
		assignment = null;
		rows = [];
		sheet = null;
		void load();
	}

	async function focusInput() {
		await tick();
		document.getElementById(inputId)?.focus();
	}

	async function move(target: StatusRow, event: MouseEvent) {
		const input = document.getElementById(inputId);
		if (input === document.activeElement) input?.blur();
		const started = navigations;
		const isSaved = await queue.settled();
		if (started !== navigations) return;
		if (!isSaved || draft !== null) return focusInput();
		const address = resolve(
			`/sections/[sectionId]/assignments/[assignmentId]/reading/[ownerId]${query}`,
			{ sectionId, assignmentId, ownerId: target.owner.id }
		);
		outcome = null;
		await goto(address, { replace: true });
		if (event.detail === 0) await focusInput();
	}

	beforeNavigate(() => {
		navigations += 1;
	});

	$effect(() => {
		void `${sectionId}/${assignmentId}`;
		if (isLecturer) untrack(start);
	});

	$effect(() => {
		if (row) opened.lastRead = { assignmentId, ownerId, address: listAddress };
	});
</script>

<svelte:head>
	<title>
		{assignment && row
			? m.reading_title({
					owner: row.owner.name,
					title: assignment.title,
					section: opened.label
				})
			: m.assignments_title({ name: opened.label })}
	</title>
</svelte:head>

{#snippet notice(text: string)}
	<p class="px-4 py-3 text-muted-foreground">{text}</p>
{/snippet}

<section class="flex min-w-0 flex-col">
	<div class="px-4 pt-2">
		<Button variant="link" class="px-0" href={listAddress}>
			<ArrowLeftIcon aria-hidden="true" />
			{m.reading_back()}
		</Button>
		{#if assignment}
			<h2 class="pb-2 font-semibold wrap-anywhere">{assignment.title}</h2>
		{/if}
	</div>
	{#if !isLecturer}
		{@render notice(m.reading_lecturer_only())}
	{:else if status === 'loading'}
		<p role="status" class="px-4 py-3 text-muted-foreground">{m.session_loading()}</p>
	{:else if status === 'missing'}
		{@render notice(m.assignments_missing())}
	{:else if status === 'failed'}
		<div role="alert" class="flex flex-col items-start gap-3 px-4 py-3">
			<p>{m.reading_failed()}</p>
			<Button variant="outline" onclick={start}>{m.action_retry()}</Button>
		</div>
	{:else if row}
		<ReadingPanel
			{sectionId}
			{assignmentId}
			{row}
			{assessment}
			minimums={sheet?.scheme.rubricMinimums ?? []}
			{score}
			{outcome}
			{queue}
			{inputId}
			{previous}
			{next}
			onmove={move}
			ontype={(typed: ParsedHundredths | null) => (draft = typed)}
		/>
	{:else}
		{@render notice(m.reading_unknown_owner())}
	{/if}
</section>

<LeaveDialog
	isAtRisk={queued.size > 0 || draft !== null}
	title={m.scores_leave_title()}
	body={m.scores_leave_body()}
	stayLabel={m.scores_leave_stay()}
	leaveLabel={m.scores_leave_go()}
	shouldLeaveOnceSafe
/>
