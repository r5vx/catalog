<script lang="ts">
	import { fitOnScreen } from '$lib/fitOnScreen';
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import CategoryTabs from '$lib/CategoryTabs.svelte';
	import LibraryHeader from '$lib/LibraryHeader.svelte';
	import NotesTabs from '$lib/NotesTabs.svelte';
	import NoteIcon from '$lib/NoteIcon.svelte';
	import { confirmAction } from '$lib/confirm.svelte';
	import type { PageData } from './$types';
	import { shortDate } from '$lib/dates';
	import { save } from '$lib/save.svelte';

	let { data }: { data: PageData } = $props();
	const pm = $derived(page.data.altMode);

	type Deleted = (typeof data.deleted)[number];
	const notes = $derived(data.deleted);

	function daysLeft(deletedAt: string) {
		const left = Math.ceil((Date.parse(deletedAt) + data.keepDays * 86_400_000 - Date.now()) / 86_400_000);
		return left <= 1 ? 'Deleted for good tomorrow' : `${left} days left`;
	}

	const act = (note: Deleted, action: 'restore' | 'erase') =>
		save('/api/notes', { id: note.id, action }, 'PATCH', note.locked ? 'That page is locked. Open it and enter your PIN first.' : undefined);

	async function restore(note: Deleted) {
		if (await act(note, 'restore')) await invalidateAll();
	}

	async function eraseOne(note: Deleted) {
		const yes = await confirmAction({ title: `Delete "${note.title}" for good?`, message: "This can't be undone.", confirmLabel: 'Delete forever' });
		if (yes && (await act(note, 'erase'))) await invalidateAll();
	}

	let menu = $state<{ x: number; y: number; note: Deleted } | null>(null);

	function openMenu(e: MouseEvent, note: Deleted) {
		e.preventDefault();
		menu = { x: Math.min(e.clientX, window.innerWidth - 200), y: Math.min(e.clientY, window.innerHeight - 140), note };
	}

	async function eraseAll() {
		const count = notes.length;
		const yes = await confirmAction({
			title: `Delete ${count === 1 ? 'this page' : `all ${count} pages`} for good?`,
			message: "This can't be undone.",
			confirmLabel: 'Delete forever'
		});
		if (!yes) return;
		let gone = false;
		// (Locked ones last: why they're still there stays on screen.)
		for (const note of [...notes].sort((a, b) => Number(a.locked) - Number(b.locked))) if (await act(note, 'erase')) gone = true;
		if (gone) await invalidateAll();
	}
</script>

<svelte:head><title>Recently deleted · Notes · Catalog</title></svelte:head>

<LibraryHeader
	categories={data.categories}
	countByCategory={data.countByCategory}
	total={data.total}
	completed={data.completed}
	completedByCategory={data.completedByCategory}
	altMode={pm}
/>

<CategoryTabs
	categories={data.categories}
	countByCategory={data.countByCategory}
	total={data.total}
	noteCount={data.noteCount}
	friendCount={data.friendCount}
	active="notes"
	altMode={pm}
/>

<NotesTabs pageCount={data.pageCount} deletedCount={notes.length} tags={data.tags} active="deleted" />

{#if notes.length === 0}
	<div class="empty">
		<h2>Nothing in Recently deleted</h2>
		<p class="muted">Deleted pages wait here for {data.keepDays} days before they're gone for good.</p>
		<a href="/notes" class="btn action-chip">Back to notes</a>
	</div>
{:else}
	<div class="intro">
		<p class="muted small">Pages are deleted for good {data.keepDays} days after you delete them.</p>
		<button type="button" class="btn action-chip btn-danger" onclick={eraseAll}>Delete all for good</button>
	</div>

	<ul class="pages">
		{#each notes as note (note.id)}
			<li oncontextmenu={(e) => openMenu(e, note)}>
				<a href="/notes/{note.id}" class="open" class:locked={note.locked}>
					<span class="name">
						{#if note.locked}<span class="padlock" aria-label="Locked"><NoteIcon name="lock" size={13} /></span>{/if}
						<span data-no-translate={note.title === 'Untitled' ? undefined : ''}>{note.title}</span>
					</span>
					<span class="when faint tabular">Deleted {shortDate(note.deletedAt)} · {daysLeft(note.deletedAt)}</span>
					<span class="preview faint">{note.locked ? 'Locked' : note.text.slice(0, 300) || 'Empty'}</span>
				</a>
				<div class="actions">
					<button type="button" class="btn" onclick={() => restore(note)}>Restore</button>
					<button type="button" class="btn btn-danger" onclick={() => eraseOne(note)}>Delete forever</button>
				</div>
			</li>
		{/each}
	</ul>
{/if}

{#if menu}
	{@const note = menu.note}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="ctx-backdrop" onclick={() => (menu = null)} oncontextmenu={(e) => { e.preventDefault(); menu = null; }}></div>
	<div class="ctx-menu" use:fitOnScreen style="left: {menu.x}px; top: {menu.y}px;">
		<a href="/notes/{note.id}" onclick={() => (menu = null)}>Open</a>
		<button type="button" onclick={() => { menu = null; restore(note); }}>Restore</button>
		<hr />
		<button type="button" class="ctx-danger" onclick={() => { menu = null; eraseOne(note); }}>Delete forever</button>
	</div>
{/if}

<style>
	.small {
		font-size: var(--text-sm);
		margin: 0;
	}

	.intro {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px;
		margin-bottom: 12px;
	}

	.pages {
		list-style: none;
		margin: 0;
		padding: 0;
		border-top: 1px solid var(--rule);
	}

	.pages li {
		display: flex;
		align-items: center;
		gap: 12px;
		border-bottom: 1px solid var(--rule);
	}

	.open {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 3px;
		padding: 14px 4px;
	}

	.open:hover {
		background: var(--surface);
	}

	.name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.padlock {
		font-size: 0.8em;
		margin-right: 3px;
	}

	.when {
		font-size: var(--text-xs);
	}

	.preview {
		font-size: var(--text-sm);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.locked .preview {
		font-style: italic;
	}

	.actions {
		display: flex;
		gap: 6px;
		flex: none;
	}

	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		text-align: center;
		padding: 72px 20px;
		border: 1px dashed var(--rule-firm);
		border-radius: var(--radius);
	}

	.empty h2 {
		font-size: var(--text-xl);
	}

	@media (max-width: 560px) {
		.pages li {
			flex-direction: column;
			align-items: stretch;
			gap: 0;
			padding-bottom: 12px;
		}
	}
</style>
