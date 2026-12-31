<script lang="ts">
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import SubmissionItems from '#lib/components/SubmissionItems.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { SubmissionView } from '#lib/server/submissions.ts';
	import { formatWib } from '#lib/wib-time.ts';

	type Props = { headingId: string; sectionId: string; submission: SubmissionView };

	let { headingId, sectionId, submission }: Readonly<Props> = $props();

	const moment = $derived(formatWib(new Date(submission.submittedAt), getLocale()));
</script>

<div class="flex min-w-0 flex-col gap-3 rounded-md border px-3 py-3">
	<h4
		id={headingId}
		tabindex="-1"
		class="flex items-center gap-2 self-start rounded-md font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
	>
		<CircleCheckIcon aria-hidden="true" class="size-5 shrink-0" />
		{m.submissions_submitted()}
	</h4>
	<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
		<dt class="text-muted-foreground">{m.submissions_fact_time()}</dt>
		<dd><time datetime={submission.submittedAt}>{m.submissions_time({ moment })}</time></dd>
		<dt class="text-muted-foreground">{m.submissions_fact_punctuality()}</dt>
		<dd class={['font-medium', submission.isLate && 'text-destructive']}>
			{submission.isLate ? m.submissions_late() : m.submissions_on_time()}
		</dd>
		<dt class="text-muted-foreground">{m.submissions_fact_sender()}</dt>
		<dd class="wrap-anywhere">{submission.submittedBy.name}</dd>
	</dl>
	<SubmissionItems {sectionId} items={submission.items} />
</div>
