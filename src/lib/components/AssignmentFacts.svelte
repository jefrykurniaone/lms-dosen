<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { AssignmentSummary } from '#lib/server/assignments.ts';
	import { formatWib } from '#lib/wib-time.ts';

	type Props = { assignment: AssignmentSummary };

	let { assignment }: Readonly<Props> = $props();
</script>

<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
	<dt class="text-muted-foreground">{m.assignments_kind_label()}</dt>
	<dd>
		{assignment.kind === 'group' ? m.assignments_kind_group() : m.assignments_kind_individual()}
	</dd>
	<dt class="text-muted-foreground">{m.assignments_fact_due()}</dt>
	<dd>
		<time datetime={assignment.dueAt}>
			{m.assignments_due_at({ moment: formatWib(new Date(assignment.dueAt), getLocale()) })}
		</time>
	</dd>
	<dt class="text-muted-foreground">{m.assignments_fact_state()}</dt>
	<dd class="font-medium">
		{assignment.closedAt ? m.assignments_state_closed() : m.assignments_state_open()}
	</dd>
</dl>
