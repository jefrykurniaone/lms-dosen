<script lang="ts">
	import FileUpIcon from '@lucide/svelte/icons/file-up';
	import { onDestroy, tick } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { failureCode } from '#lib/auth-client.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import * as Dialog from '#lib/components/ui/dialog/index.ts';
	import { Input } from '#lib/components/ui/input/index.ts';
	import { Label } from '#lib/components/ui/label/index.ts';
	import StudentTable from '#lib/components/StudentTable.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';
	import {
		classifyRows,
		FILE_LIMITS,
		numbersToPreview,
		studentsToEnroll,
		type ClassifiedRow
	} from '#lib/student-import/classify-rows.ts';
	import * as batches from '#lib/student-import/send-batches.ts';

	type FileEvent = Event & { currentTarget: HTMLInputElement };
	type Props = { section: SectionView; onenrolled: () => Promise<void> };

	let { section, onenrolled }: Readonly<Props> = $props();

	const id = $props.id();
	const FAILURES: Record<string, () => string> = {
		network_error: m.failure_network,
		unauthenticated: m.import_session_ended
	};

	let tools: Awaited<ReturnType<typeof loadTools>> | null = null;
	let isOpen = $state(false);
	let isReading = $state(false);
	let isSending = $state(false);
	let isLeaving = $state(false);
	let hasDownloaded = $state(false);
	let failure = $state('');
	let rows = $state<ClassifiedRow[]>([]);
	let run = $state<batches.ImportRun | null>(null);

	const chosen = $derived(studentsToEnroll(rows));
	const isDone = $derived(run !== null && batches.isFinished(run));
	const passwords = $derived(run ? batches.newPasswords(run) : []);
	const isAtRisk = $derived(
		isOpen && run !== null && (!isDone || (passwords.length > 0 && !hasDownloaded))
	);

	function doneLines(finished: batches.ImportRun): string[] {
		const count = (status: ClassifiedRow['status']) =>
			rows.filter((row) => row.status === status).length;
		const known = batches.numbersWithOutcome(finished, 'already_enrolled').length;
		return [
			m.import_done_created({ count: passwords.length }),
			m.import_done_enrolled({ count: batches.numbersWithOutcome(finished, 'enrolled').length }),
			m.import_done_already({ count: count('enrolled') + known }),
			m.import_count_problem({ count: count('problem') })
		];
	}

	async function loadTools() {
		const reader = await import('#lib/student-import/parse-workbook.ts');
		return { ...reader, ...(await import('#lib/student-import/password-list.ts')) };
	}

	function reset() {
		if (run) batches.stopImport(run);
		run = null;
		rows = [];
		failure = '';
		hasDownloaded = false;
		isLeaving = false;
	}

	async function focusOn(name: string) {
		await tick();
		document.getElementById(`${id}-${name}`)?.focus();
	}

	function askBeforeLeaving() {
		isLeaving = true;
		void focusOn('leave');
	}

	async function open() {
		reset();
		isOpen = true;
		try {
			tools ??= await loadTools();
		} catch (error) {
			failure = explain(error);
		}
	}

	function changeOpen(shouldOpen: boolean) {
		if (shouldOpen) void open();
		else if (isAtRisk) askBeforeLeaving();
		else discard();
	}

	function discard() {
		if (run && !isDone) void onenrolled();
		isOpen = false;
	}

	function explain(error: unknown): string {
		if (tools && error instanceof tools.WorkbookError) return tools.explainProblem(error, m);
		const text = FAILURES[failureCode(error)] ?? m.failure_unexpected;
		return tools ? text() : m.import_tools_failed();
	}

	function forgetFile({ currentTarget }: FileEvent) {
		currentTarget.value = '';
	}

	async function readFile({ currentTarget }: FileEvent) {
		const file = currentTarget.files?.[0];
		if (!file || isReading) return;
		isReading = true;
		failure = '';
		rows = [];
		try {
			tools ??= await loadTools();
			const found = await tools.parseWorkbook(file);
			const previews = await batches.fetchPreviews(section.id, numbersToPreview(found));
			rows = classifyRows(found, previews);
			await focusOn('step');
		} catch (error) {
			failure = explain(error);
		} finally {
			isReading = false;
		}
	}

	async function send() {
		if (!run) run = batches.startImport(section.id, chosen);
		const sent = run;
		isSending = true;
		hasDownloaded = false;
		failure = '';
		void focusOn('step');
		try {
			await batches.continueImport(sent);
			void onenrolled();
		} catch (error) {
			if (run === sent) failure = explain(error);
		}
		if (run !== sent) return;
		isSending = false;
		if (!isLeaving) void focusOn('step');
	}

	async function download() {
		const { course, program, name } = section;
		const label = m.section_label({ course: course.name, program: program.name, name });
		try {
			await tools?.savePasswordList(label, passwords, m);
			hasDownloaded = true;
			isLeaving = false;
			failure = '';
		} catch (error) {
			failureCode(error);
			failure = m.import_download_failed();
		}
	}

	beforeNavigate((navigation) => {
		if (!isAtRisk) return;
		navigation.cancel();
		askBeforeLeaving();
	});
	onDestroy(reset);
</script>

{#snippet chooser()}
	<div class="flex flex-col gap-2">
		<Label for="{id}-file">{m.import_file()}</Label>
		<Input
			id="{id}-file"
			type="file"
			accept=".xlsx"
			aria-describedby="{id}-hint"
			onclick={forgetFile}
			onchange={readFile}
		/>
		<p id="{id}-hint" class="text-muted-foreground">{m.import_description(FILE_LIMITS)}</p>
		<p role="status" class="empty:hidden">{isReading ? m.import_reading() : ''}</p>
	</div>
{/snippet}

{#snippet stepHeading(text: string)}
	<h3 id="{id}-step" tabindex="-1" class="text-base font-semibold wrap-anywhere outline-none">
		{text}
	</h3>
{/snippet}

{#snippet preview()}
	{@render stepHeading(m.import_preview())}
	<div class="-mx-4">
		<StudentTable
			caption={m.import_preview()}
			rows={rows.map((row) => ({ ...row, key: row.rowNumber, preview: row }))}
			isPreview
		/>
	</div>
	<div class="sticky -bottom-6 -mx-6 -mb-6 flex justify-end border-t bg-popover px-6 py-3">
		{#if chosen.length > 0}
			<Button onclick={send}>{m.import_start({ count: chosen.length })}</Button>
		{:else}
			<p class="flex-1">{m.import_nobody()}</p>
		{/if}
	</div>
{/snippet}

{#snippet downloader()}
	{#if passwords.length > 0}
		<p role="status">{hasDownloaded ? m.import_downloaded() : m.import_passwords_once()}</p>
		<Button variant={isDone ? 'default' : 'outline'} onclick={download}>
			{m.import_download()}
		</Button>
	{/if}
{/snippet}

{#snippet progress({ preparedCount, total }: batches.ImportRun)}
	{@render stepHeading(isSending ? m.import_sending() : m.import_interrupted())}
	<progress
		class="h-2.5 w-full accent-brand"
		max={total}
		value={preparedCount}
		aria-label={m.import_sending()}
	></progress>
	<p>{m.import_progress({ done: preparedCount, total })}</p>
	{#if isSending}
		<p class="text-muted-foreground">{m.import_keep_open()}</p>
	{:else}
		<Button onclick={send}>{m.import_continue()}</Button>
		{@render downloader()}
	{/if}
{/snippet}

{#snippet result(finished: batches.ImportRun)}
	{const refused = $derived(batches.numbersWithOutcome(finished, 'refused'))}
	{@render stepHeading(m.import_done())}
	<ul class="list-disc pl-5">
		{#each doneLines(finished) as line (line)}<li>{line}</li>{/each}
	</ul>
	{#if refused.length > 0}
		<p class="wrap-anywhere text-destructive">
			{m.import_done_refused({ numbers: refused.join(', ') })}
		</p>
	{/if}
	{@render downloader()}
{/snippet}

{#snippet leaving()}
	<div class="flex flex-col gap-3 rounded-md border border-destructive p-3">
		<p id="{id}-leave" tabindex="-1" class="font-medium outline-none">{m.leave_heading()}</p>
		<p>{isDone ? m.import_leave_passwords() : m.import_leave_unfinished()}</p>
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="outline" onclick={() => (isLeaving = false)}>{m.leave_back()}</Button>
			<Button variant="destructive" onclick={discard}>{m.leave_anyway()}</Button>
		</div>
	</div>
{/snippet}

<Dialog.Root
	bind:open={() => isOpen, changeOpen}
	onOpenChangeComplete={(isShown) => !isShown && reset()}
>
	<Dialog.Trigger>
		{#snippet child({ props })}
			<Button {...props}>
				<FileUpIcon aria-hidden="true" />
				{m.import_open()}
			</Button>
		{/snippet}
	</Dialog.Trigger>
	<Dialog.Content
		interactOutsideBehavior="ignore"
		aria-describedby={undefined}
		class="sm:max-w-3xl"
	>
		<Dialog.Title class="pr-8 text-lg">{m.import_open()}</Dialog.Title>
		{#if isLeaving}{@render leaving()}{/if}
		<div role="alert" class="empty:hidden">
			{#if failure}
				<p class="rounded-md border border-destructive px-3 py-2 text-destructive">{failure}</p>
			{/if}
		</div>
		{#if run}
			<div class="flex flex-col items-start gap-3">
				{#if isDone}{@render result(run)}{:else}{@render progress(run)}{/if}
			</div>
		{:else}
			{@render chooser()}
			{#if rows.length > 0}{@render preview()}{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
