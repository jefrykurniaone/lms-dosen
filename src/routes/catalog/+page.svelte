<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { apiRequest } from '#lib/api-client.ts';
	import { failureCode, getSessionState } from '#lib/auth-client.ts';
	import CatalogList from '#lib/components/CatalogList.svelte';
	import LecturerShell from '#lib/components/LecturerShell.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SectionView } from '#lib/server/access.ts';
	import type { Course, Program, Term } from '#lib/server/catalog.ts';

	type Collection = 'programs' | 'courses' | 'terms';
	type Values = Record<string, string>;

	const session = getSessionState();
	const START_YEAR = /^20\d\d$/;
	const SHARED = '';

	let programs = $state<Program[]>([]);
	let courses = $state<Course[]>([]);
	let terms = $state<Term[]>([]);
	let status = $state<'loading' | 'ready' | 'failed'>('loading');

	const programItems = $derived(
		programs.map(({ id, name }) => ({ id, label: name, values: { name } }))
	);
	const courseItems = $derived(
		courses.map(({ id, name, programId }) => ({
			id,
			label: name,
			note: programNameOf(programId),
			values: { name }
		}))
	);
	const termItems = $derived(
		terms.map((term) => ({
			id: term.id,
			label: termLabel(term),
			values: { startYear: String(term.startYear), parity: term.parity }
		}))
	);

	const programFields = $derived([
		{ name: 'name', label: m.program_name_label(), problemOf: nameProblem }
	]);
	const courseFields = $derived([
		{ name: 'name', label: m.course_name_label(), problemOf: nameProblem },
		{
			name: 'programId',
			label: m.course_scope_label(),
			hint: m.course_scope_hint(),
			isFixed: true,
			options: [
				{ value: SHARED, label: m.course_shared() },
				...programs.map(({ id, name }) => ({ value: id, label: name }))
			]
		}
	]);
	const termFields = [
		{
			name: 'startYear',
			label: m.term_year_label(),
			hint: m.term_year_hint(),
			inputmode: 'numeric' as const,
			problemOf: (value: string) => (START_YEAR.test(value.trim()) ? '' : m.term_year_invalid())
		},
		{
			name: 'parity',
			label: m.term_parity_label(),
			options: [
				{ value: 'odd', label: m.term_odd() },
				{ value: 'even', label: m.term_even() }
			]
		}
	];

	function nameProblem(value: string): string {
		return value.trim() === '' ? m.name_required() : '';
	}

	function programNameOf(programId: string | null): string {
		const owner = programs.find((program) => program.id === programId);
		return owner?.name ?? m.course_shared();
	}

	function termLabel({ parity, startYear }: Term): string {
		return m.term_label({ parity, startYear, endYear: startYear + 1 });
	}

	async function loadCatalog() {
		[{ programs }, { courses }, { terms }] = await Promise.all([
			apiRequest<{ programs: Program[] }>('/api/programs'),
			apiRequest<{ courses: Course[] }>('/api/courses'),
			apiRequest<{ terms: Term[] }>('/api/terms')
		]);
	}

	async function refresh() {
		try {
			await loadCatalog();
			status = 'ready';
		} catch (error) {
			if (failureCode(error) === 'unauthenticated') session.user = null;
			status = 'failed';
		}
	}

	function start(): Promise<void> {
		status = 'loading';
		return refresh();
	}

	async function write<T>(collection: Collection, body: unknown, id?: string): Promise<T> {
		const path = `/api/${collection}${id ? `/${id}` : ''}`;
		const answer = await apiRequest<T>(path, { method: id ? 'PATCH' : 'POST', body });
		await refresh();
		return answer;
	}

	async function remove(collection: Collection, id: string): Promise<void> {
		await apiRequest(`/api/${collection}/${id}`, { method: 'DELETE' });
		await refresh();
	}

	async function saveProgram({ name }: Values, id?: string): Promise<string> {
		const { program } = await write<{ program: Program }>('programs', { name }, id);
		return program.name;
	}

	async function saveCourse({ name, programId }: Values, id?: string): Promise<string> {
		const body = id ? { name } : { name, programId: programId || null };
		const { course } = await write<{ course: Course }>('courses', body, id);
		return course.name;
	}

	async function saveTerm({ startYear, parity }: Values, id?: string): Promise<string> {
		const body = { startYear: Number(startYear), parity };
		const { term } = await write<{ term: Term }>('terms', body, id);
		return termLabel(term);
	}

	async function sectionsUsing(isUsed: (section: SectionView) => boolean) {
		const { sections } = await apiRequest<{ sections: SectionView[] }>('/api/sections');
		return sections.filter(isUsed).map(({ id, course, program, term, name }) => ({
			id,
			label: `${m.section_label({ course: course.name, program: program.name, name })}, ${termLabel(term)}`
		}));
	}

	async function usersOfProgram(programId: string) {
		await loadCatalog();
		const owned = courses.filter((course) => course.programId === programId);
		return [
			...owned.map(({ id, name }) => ({ id, label: `${m.course_label()}: ${name}` })),
			...(await sectionsUsing((section) => section.program.id === programId))
		];
	}

	$effect(() => {
		if (!session.user) void goto(resolve('/login'), { replace: true });
		else if (session.user.role !== 'lecturer') void goto(resolve('/'), { replace: true });
		else void start();
	});
</script>

<svelte:head>
	<title>{m.catalog_title()}</title>
</svelte:head>

{#if session.user?.role === 'lecturer'}
	<LecturerShell heading={m.nav_catalog()}>
		{#if status === 'loading'}
			<p role="status" class="px-4 py-10 text-muted-foreground">{m.session_loading()}</p>
		{:else if status === 'failed'}
			<div role="alert" class="flex flex-col items-start gap-3 px-4 py-6">
				<p>{m.catalog_failed()}</p>
				<Button variant="outline" onclick={start}>{m.action_retry()}</Button>
			</div>
		{:else}
			<div class="grid content-start gap-x-px gap-y-6 lg:grid-cols-3">
				<CatalogList
					heading={m.program_heading()}
					addLabel={m.program_add()}
					emptyText={m.program_empty()}
					twinText={m.program_twin()}
					items={programItems}
					fields={programFields}
					save={saveProgram}
					remove={(id: string) => remove('programs', id)}
					usersOf={usersOfProgram}
				/>
				<CatalogList
					heading={m.course_heading()}
					addLabel={m.course_add()}
					emptyText={m.course_empty()}
					twinText={m.course_twin()}
					items={courseItems}
					fields={courseFields}
					save={saveCourse}
					remove={(id: string) => remove('courses', id)}
					usersOf={(id: string) => sectionsUsing((section) => section.course.id === id)}
				/>
				<CatalogList
					heading={m.term_heading()}
					addLabel={m.term_add()}
					emptyText={m.term_empty()}
					twinText={m.term_twin()}
					items={termItems}
					fields={termFields}
					save={saveTerm}
					remove={(id: string) => remove('terms', id)}
					usersOf={(id: string) => sectionsUsing((section) => section.term.id === id)}
				/>
			</div>
		{/if}
	</LecturerShell>
{/if}
