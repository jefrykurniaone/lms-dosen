<script lang="ts">
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode } from '#lib/auth-client.ts';
	import FileLink from '#lib/components/FileLink.svelte';
	import MaterialDeleteDialog from '#lib/components/MaterialDeleteDialog.svelte';
	import MaterialEditDialog from '#lib/components/MaterialEditDialog.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { MaterialView } from '#lib/server/materials.ts';

	type Props = {
		sectionId: string;
		materials: MaterialView[];
		isEditable: boolean;
		headingId: string;
		onreordered: (sectionId: string, materials: MaterialView[]) => void;
		onchanged: () => Promise<void>;
	};
	type Question = { material: MaterialView };

	let { sectionId, materials, isEditable, headingId, onreordered, onchanged }: Readonly<Props> =
		$props();

	const id = $props.id();
	const DIRECTIONS = [
		{ name: 'up', step: -1, label: () => m.materials_move_up() },
		{ name: 'down', step: 1, label: () => m.materials_move_down() }
	] as const;
	const FAILURES: Record<string, () => string> = {
		material_list_changed: () => m.materials_list_changed(),
		network_error: () => m.failure_network(),
		section_not_found: () => m.section_missing_description(),
		unauthenticated: () => m.failure_session_ended()
	};

	let editing = $state<Question | null>(null);
	let removing = $state<Question | null>(null);
	let announcement = $state('');
	let isMoving = false;

	function orderAfter(from: number, to: number): string[] {
		const ids = materials.map((material) => material.id);
		ids.splice(to, 0, ...ids.splice(from, 1));
		return ids;
	}

	async function explain(error: unknown) {
		const code = failureCode(error);
		toast.error((FAILURES[code] ?? m.failure_unexpected)(), {
			duration: Number.POSITIVE_INFINITY,
			id: 'material-order-failed'
		});
		if (code === 'material_list_changed') await onchanged();
	}

	async function keepFocus(buttonId: string) {
		await tick();
		const focused = document.activeElement;
		if (focused && focused !== document.body && focused.id !== buttonId) return;
		(document.getElementById(buttonId) ?? document.getElementById(headingId))?.focus();
	}

	async function move(from: number, to: number, buttonId: string) {
		if (isMoving || !materials[to]) return;
		isMoving = true;
		const requested = sectionId;
		const moved = materials[from]!;
		try {
			const answer = await apiRequest<{ materials: MaterialView[] }>(
				`/api/sections/${requested}/material-order`,
				{ method: 'PUT', body: { materialIds: orderAfter(from, to) } }
			);
			onreordered(requested, answer.materials);
			const position = answer.materials.findIndex((material) => material.id === moved.id) + 1;
			const total = answer.materials.length;
			announcement = m.materials_moved({ title: moved.title, position, total });
		} catch (error) {
			await explain(error);
		} finally {
			isMoving = false;
		}
		await keepFocus(buttonId);
	}
</script>

{#snippet actions(material: MaterialView, index: number, titleId: string)}
	<div class="flex flex-wrap gap-2">
		{#each DIRECTIONS as { name, step, label } (name)}
			{const buttonId = $derived(`${id}-${name}-${material.id}`)}
			<Button
				id={buttonId}
				variant="outline"
				size="sm"
				aria-describedby={titleId}
				aria-disabled={!materials[index + step]}
				class="aria-disabled:opacity-50"
				onclick={() => move(index, index + step, buttonId)}
			>
				{label()}
			</Button>
		{/each}
		<Button
			variant="outline"
			size="sm"
			aria-describedby={titleId}
			onclick={() => (editing = { material })}
		>
			{m.materials_edit()}
		</Button>
		<Button
			variant="outline"
			size="sm"
			aria-describedby={titleId}
			onclick={() => (removing = { material })}
		>
			{m.action_delete()}
		</Button>
	</div>
{/snippet}

{#if materials.length === 0}
	<p class="border-t px-4 py-6 text-muted-foreground">{m.materials_empty()}</p>
{:else}
	<ul class="border-t">
		{#each materials as material, index (material.id)}
			{const titleId = $derived(`${id}-title-${material.id}`)}
			<li class="flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
				<h3 id={titleId} class="font-medium wrap-anywhere">{material.title}</h3>
				<FileLink {sectionId} file={material.file} />
				{#if isEditable}
					{@render actions(material, index, titleId)}
				{/if}
			</li>
		{/each}
	</ul>
{/if}
<p role="status" class="sr-only">{announcement}</p>
{#key editing}
	{#if editing}
		<MaterialEditDialog {sectionId} material={editing.material} {headingId} {onchanged} />
	{/if}
{/key}
{#key removing}
	{#if removing}
		<MaterialDeleteDialog {sectionId} material={removing.material} {headingId} {onchanged} />
	{/if}
{/key}
