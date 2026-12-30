<script lang="ts">
	import type { AssignmentView } from '#lib/server/assignments.ts';

	type Props = { sectionId: string; assignment: AssignmentView };

	let { sectionId, assignment }: Readonly<Props> = $props();
</script>

<div hidden data-section={sectionId} data-assignment={assignment.id}></div>
