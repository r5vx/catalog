<script lang="ts">
	import { fitOnScreen } from '$lib/fitOnScreen';
	import { p } from '$lib/altText';
	import MoreButton from '$lib/MoreButton.svelte';
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import CategoryTabs from '$lib/CategoryTabs.svelte';
	import LibraryHeader from '$lib/LibraryHeader.svelte';
	import NotesTabs from '$lib/NotesTabs.svelte';
	import TabIcon from '$lib/TabIcon.svelte';
	import NoteIcon from '$lib/NoteIcon.svelte';
	import { askText } from '$lib/confirm.svelte';
	import { onMount } from 'svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const pm = $derived(page.data.altMode);

	/** Looking at one tag's pages: /notes?tag=3. */
	const activeTag = $derived(Number(page.url.searchParams.get('tag')) || null);
	const tagName = (id: number) => data.tags.find((t) => t.id === id)?.name ?? '';

	let query = $state('');
	const words = $derived(query.toLowerCase().split(/\s+/).filter(Boolean));
	const viewKey = 'catalog:notesView';
	let notesView = $state<'tiles' | 'list'>('tiles');
	let manualOrder = $state<number[] | null>(null);
	let drag = $state<{ id: number; pointer: number; over: number | null } | null>(null);

	onMount(() => {
		try {
			if (localStorage.getItem(viewKey) === 'list') notesView = 'list';
		} catch {}
	});

	function setView(view: typeof notesView) {
		notesView = view;
		try { localStorage.setItem(viewKey, view); } catch {}
	}

	const ordered = $derived.by(() => {
		if (!manualOrder) return data.notes;
		const rank = new Map(manualOrder.map((id, index) => [id, index]));
		return data.notes.slice().sort((a, b) => Number(b.pinned) - Number(a.pinned)
			|| (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
	});
	const inTag = $derived(activeTag ? ordered.filter((note) => note.tagIds.includes(activeTag)) : ordered);

	// Every word has to appear somewhere — the same rule as the library search.
	const shown = $derived(
		words.length === 0
			? inTag
			: inTag.filter((note) => {
					const haystack = `${note.title} ${note.text}`.toLowerCase();
					return words.every((w) => haystack.includes(w));
				})
	);

	/** The bit of the note around the first match, so you can see why it came up. */
	function snippet(text: string) {
		const lower = text.toLowerCase();
		for (const w of words) {
			const i = lower.indexOf(w);
			if (i < 0) continue;
			const start = Math.max(0, i - 40);
			return {
				before: (start > 0 ? '…' : '') + text.slice(start, i),
				match: text.slice(i, i + w.length),
				after: text.slice(i + w.length, i + w.length + 200)
			};
		}
		return null;
	}

	const when = (iso: string) =>
		new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

	/* ------------------------------------------------ sorting (remembered) */

	async function setSort(sort: string) {
		if (sort === 'manual') return;
		manualOrder = null;
		drag = null;
		if (sort === data.sort) return;
		await fetch('/api/notes/tags', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ sort })
		});
		invalidateAll();
	}

	/* ------------------------------------------------ right-click menu */

	type Note = (typeof data.notes)[number];
	let menu = $state<{ x: number; y: number; note: Note } | null>(null);
	let problem = $state('');

	function moveNote(id: number, target: number) {
		const source = shown.find(note => note.id === id);
		const visible = shown.filter(note => note.pinned === source?.pinned).map(note => note.id);
		const from = visible.indexOf(id);
		const to = visible.indexOf(target);
		if (from < 0 || to < 0 || from === to) return;
		const set = new Set(visible);
		visible.splice(from, 1);
		visible.splice(to, 0, id);
		let next = 0;
		manualOrder = ordered.map(note => set.has(note.id) ? visible[next++] : note.id);
		// Kept (it was only while the page stayed open): Notes opens in this order next time.
		void fetch('/api/notes/tags', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ sort: 'manual', order: manualOrder })
		}).catch(() => {});
	}

	function startDrag(event: PointerEvent, note: Note) {
		if (!event.isPrimary || event.button !== 0) return;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		drag = { id: note.id, pointer: event.pointerId, over: null };
	}

	function dragTarget(event: PointerEvent, note: Note, scroll = false) {
		if (!drag || drag.pointer !== event.pointerId) return null;
		if (scroll && event.clientY > window.innerHeight - 45) window.scrollBy(0, 18);
		else if (scroll && event.clientY < 45) window.scrollBy(0, -18);
		const card = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-note]');
		const id = Number(card?.dataset.note);
		return id !== note.id && shown.some(other => other.id === id && other.pinned === note.pinned) ? id : null;
	}

	function stopDrag(event: PointerEvent, note: Note) {
		if (drag?.pointer !== event.pointerId) return;
		const target = dragTarget(event, note);
		drag = null;
		if (target !== null) moveNote(note.id, target);
	}

	function moveWithKey(event: KeyboardEvent, note: Note) {
		const delta = ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : 0;
		if (!delta) return;
		event.preventDefault();
		const group = shown.filter(other => other.pinned === note.pinned);
		const next = group[group.findIndex(other => other.id === note.id) + delta];
		if (next) moveNote(note.id, next.id);
	}

	function openMenu(e: MouseEvent, note: Note) {
		e.preventDefault();
		menu = { x: Math.min(e.clientX, window.innerWidth - 220), y: Math.min(e.clientY, window.innerHeight - 320), note };
	}

	async function patch(body: Record<string, unknown>) {
		menu = null;
		problem = '';
		const response = await fetch('/api/notes', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
		if (!response.ok) problem = "That didn't work. Try again.";
		await invalidateAll();
	}

	const pin = (note: Note) => patch({ id: note.id, action: 'pin', pinned: !note.pinned });
	const toggleTag = (note: Note, tagId: number) =>
		patch({ id: note.id, action: 'tag', tagId, on: !note.tagIds.includes(tagId) });

	async function newTag(note: Note) {
		menu = null;
		const name = await askText({ title: 'New tag', placeholder: 'Tag name', confirmLabel: 'Add tag' });
		if (name) patch({ id: note.id, action: 'tag', tagName: name, on: true });
	}

	async function remove(note: Note) {
		menu = null;
		problem = '';
		const response = await fetch('/api/notes', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: note.id })
		});
		if (response.status === 403) problem = `"${note.title}" is locked. Open it and enter your PIN to delete it.`;
		await invalidateAll();
	}
</script>

<svelte:head><title>{pm ? p('alt:Notes') : 'Notes'} · {pm ? p('alt:Catalog#2') : 'Catalog'}</title></svelte:head>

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
	watchingCount={data.watchingCount}
	friendCount={data.friendCount}
	active="notes"
	altMode={pm}
/>

{#if data.deletedCount > 0 || data.tags.length > 0}
	<NotesTabs pageCount={data.notes.length} deletedCount={data.deletedCount} tags={data.tags} active={activeTag ?? 'pages'} />
{/if}

{#snippet newPage()}
	<form method="POST" action="?/create">
		{#if activeTag}<input type="hidden" name="tag" value={activeTag} />{/if}
		<button type="submit" class="btn action-chip btn-primary"><TabIcon name="add" /> New page</button>
	</form>
{/snippet}

<div class="notes-heading">
	<span class="notes-icon"><TabIcon name="notes" /></span>
	<h2>{pm ? p('alt:Notes') : 'Notes'}</h2>
</div>

{#if data.notes.length === 0}
	<div class="empty">
		<h3>No pages yet</h3>
		<p class="muted">Anything you want to keep that isn't a movie.</p>
		{@render newPage()}
	</div>
{:else}
	<div class="toolbar">
		<input
			type="search"
			placeholder={pm ? p('alt:Search notes…') : 'Search notes…'}
			aria-label="Search notes"
			bind:value={query}
		/>
		<SelectMenu
			ariaLabel="Sort notes"
			value={manualOrder || data.sort === 'manual' ? 'manual' : data.sort}
			options={[
				...(manualOrder || data.sort === 'manual' ? [{ value: 'manual', label: 'My order' }] : []),
				{ value: 'updated', label: 'Last edited' },
				{ value: 'created', label: 'Date created' },
				{ value: 'title', label: 'Name A–Z' }
			]}
			onchange={(next) => setSort(next)}
		/>
		<div class="view-picker" role="group" aria-label="Notes view">
			<button type="button" aria-pressed={notesView === 'tiles'} onclick={() => setView('tiles')}>Tiles</button>
			<button type="button" aria-pressed={notesView === 'list'} onclick={() => setView('list')}>List</button>
		</div>
		{@render newPage()}
	</div>
	<p class="muted count tabular">
		{words.length ? `${shown.length} of ` : ''}{inTag.length}
		{inTag.length === 1 ? 'page' : 'pages'}{activeTag ? ` tagged ${tagName(activeTag)}` : ''}
	</p>
	{#if problem}<p class="msg bad" role="alert">{problem}</p>{/if}

	{#if shown.length === 0}
		<p class="muted empty">
			{words.length ? `No notes match “${query.trim()}”.` : 'No pages have this tag yet. Right-click a page to tag it.'}
		</p>
	{:else}
		<ul class="pages" class:list={notesView === 'list'}>
			{#each shown as note (note.id)}
				{@const hit = words.length && !note.locked ? snippet(note.text) : null}
				<li class="has-more" data-note={note.id} class:dragging={drag?.id === note.id} class:drop-target={drag?.over === note.id}
					oncontextmenu={(e) => openMenu(e, note)}>
					<a href="/notes/{note.id}" class:locked={note.locked} class:pinned={note.pinned}>
						<span class="name">
							{#if note.pinned}<span class="pin" title="Pinned" aria-label="Pinned"><NoteIcon name="pin" size={13} /></span>{/if}
							{#if note.locked}<span class="padlock" aria-label="Locked"><NoteIcon name="lock" size={13} /></span>{/if}
							<span data-no-translate={note.title === 'Untitled' ? undefined : ''}>{note.title}</span>
						</span>
						{#if note.tagIds.length}
							<span class="tags">
								{#each note.tagIds as tagId (tagId)}
									<span class="tag-chip">{tagName(tagId)}</span>
								{/each}
							</span>
						{/if}
						<span class="preview">
							{#if note.locked}
								Locked
							{:else if hit}
								{hit.before}<mark>{hit.match}</mark>{hit.after}
							{:else}
								{note.text.slice(0, 300) || (note.imageCount ? (note.imageCount === 1 ? 'Image' : `${note.imageCount} images`) : 'Empty')}
							{/if}
						</span>
						<span class="when muted tabular">
							{data.sort === 'created' ? `Created ${when(note.createdAt)}` : `Edited ${when(note.updatedAt)}`}
						</span>
					</a>
					<button type="button" class="drag-note" aria-label="Move {note.title}" title="Drag to move, or use arrow keys"
						onpointerdown={(event) => startDrag(event, note)}
						onpointermove={(event) => { if (drag?.pointer === event.pointerId) drag.over = dragTarget(event, note, true); }}
						onpointerup={(event) => stopDrag(event, note)}
						onlostpointercapture={(event) => { if (drag?.pointer === event.pointerId) drag = null; }}
						onkeydown={(event) => moveWithKey(event, note)}>
						<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
							<circle cx="9" cy="5" r="1.65" /><circle cx="15" cy="5" r="1.65" />
							<circle cx="9" cy="12" r="1.65" /><circle cx="15" cy="12" r="1.65" />
							<circle cx="9" cy="19" r="1.65" /><circle cx="15" cy="19" r="1.65" />
						</svg>
					</button>
					<MoreButton label="Options for {note.title}" top={13} onopen={(e) => openMenu(e, note)} />
				</li>
			{/each}
		</ul>
	{/if}
{/if}

{#if menu}
	{@const note = menu.note}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="ctx-backdrop" onclick={() => (menu = null)} oncontextmenu={(e) => { e.preventDefault(); menu = null; }}></div>
	<div class="ctx-menu" use:fitOnScreen style="left: {menu.x}px; top: {menu.y}px;">
		<a href="/notes/{note.id}" onclick={() => (menu = null)}>Open</a>
		<button type="button" onclick={() => pin(note)}>{note.pinned ? 'Unpin' : 'Pin to top'}</button>
		<hr />
		<span class="ctx-label">Tags</span>
		{#each data.tags as tag (tag.id)}
			<button type="button" class="ctx-tag" onclick={() => toggleTag(note, tag.id)}>
				<span class="check" aria-hidden="true">{#if note.tagIds.includes(tag.id)}<NoteIcon name="check" size={13} />{/if}</span>{tag.name}
			</button>
		{/each}
		<button type="button" class="ctx-tag" onclick={() => newTag(note)}><span class="check" aria-hidden="true">+</span>New tag…</button>
		<hr />
		<button type="button" class="ctx-danger" onclick={() => remove(note)}>Delete</button>
	</div>
{/if}

<style>
	.notes-heading {
		display: flex;
		align-items: center;
		gap: 12px;
		margin: 20px 0 16px;
	}

	.notes-heading h2 {
		font-size: 2rem;
		line-height: 1.12;
	}

	.notes-icon {
		display: grid;
		place-items: center;
		width: 38px;
		height: 38px;
		border: 1px solid var(--rule);
		border-radius: 10px;
		background: var(--accent-bg);
		color: var(--ink);
	}

	.padlock {
		font-size: 0.8em;
		margin-right: 3px;
	}

	.locked .preview {
		font-style: italic;
	}

	.toolbar {
		display: flex;
		gap: 10px;
		margin-bottom: 12px;
		padding: 10px;
		border: 1px solid var(--rule);
		border-radius: 12px;
		background: var(--surface);
	}

	.toolbar input {
		flex: 1;
		min-width: 0;
	}

	.toolbar select {
		width: auto;
		min-width: 140px;
	}

	.view-picker {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 2px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--sunk);
	}
	.view-picker button {
		padding: 5px 9px;
		border: 1px solid transparent;
		border-radius: inherit;
		background: transparent;
		color: var(--ink-soft);
		font: 600 .82rem var(--body);
		cursor: pointer;
	}
	.view-picker button:hover { color: var(--ink); }
	.view-picker button[aria-pressed='true'] {
		border-color: var(--rule);
		background: var(--surface);
		color: var(--ink);
	}

	.pin {
		margin-right: 3px;
		color: var(--accent);
	}

	.tag-chip {
		padding: 2px 8px;
		border-radius: 100px;
		background: var(--surface-2);
		color: var(--ink-soft);
		font-size: 0.72rem;
		font-weight: 600;
	}
	.tags { display: flex; flex-wrap: wrap; gap: 5px; }

	.ctx-backdrop {
		position: fixed;
		inset: 0;
		z-index: 900;
	}

	.ctx-menu {
		position: fixed;
		z-index: 901;
		min-width: 200px;
		max-height: 70vh;
		overflow-y: auto;
		padding: 4px 0;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
	}

	.ctx-menu button,
	.ctx-menu a {
		display: block;
		width: 100%;
		padding: 8px 14px;
		border: none;
		background: none;
		color: var(--ink);
		text-align: left;
		font-size: 0.88rem;
		cursor: pointer;
	}

	.ctx-menu button:hover,
	.ctx-menu a:hover {
		background: var(--accent);
		color: var(--accent-ink, #fff);
	}

	.ctx-menu hr {
		border: none;
		border-top: 1px solid var(--rule);
		margin: 4px 0;
	}

	.ctx-label {
		display: block;
		padding: 4px 14px 2px;
		font-size: 0.7rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	.check {
		display: inline-block;
		width: 1.3em;
	}

	.ctx-danger {
		color: var(--danger, #c33) !important;
	}

	.ctx-danger:hover {
		background: var(--danger, #c33) !important;
		color: #fff !important;
	}

	@media (max-width: 560px) {
		.toolbar {
			flex-wrap: wrap;
		}

		.toolbar input {
			flex-basis: 100%;
		}

		.toolbar select {
			flex: 1;
		}
	}

	mark {
		background: var(--accent-bg);
		color: inherit;
		border-radius: 2px;
		padding: 0 1px;
	}

	.count {
		font-size: 0.82rem;
		margin: 0 0 12px 2px;
	}

	.pages {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 248px), 1fr));
		gap: 12px;
	}

	.pages li {
		display: flex;
		position: relative;
		min-width: 0;
	}

	.pages a {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 7px;
		padding: 16px 16px 16px 42px;
		border: 1px solid var(--rule);
		border-radius: 12px;
		background: var(--surface);
		box-shadow: var(--shadow);
	}

	.pages a.pinned {
		border-top-color: var(--accent);
		background: linear-gradient(var(--accent-bg), var(--surface) 78px);
	}

	.pages a:hover {
		border-color: var(--accent);
	}

	.drag-note {
		position: absolute;
		top: 9px;
		left: 6px;
		display: grid;
		place-items: center;
		width: 32px;
		height: 34px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-soft);
		cursor: grab;
		touch-action: none;
	}
	.drag-note:hover, .drag-note:focus-visible { background: var(--surface-2); color: var(--ink); }
	.drag-note:active { cursor: grabbing; }
	.dragging a { opacity: .55; }
	.pages .drop-target a { border-color: var(--accent); outline: 2px solid var(--accent); outline-offset: 1px; }

	.name {
		font: 600 1.14rem/1.3 var(--display);
		padding-right: 24px;
		overflow-wrap: anywhere;
	}

	.when {
		font-size: 0.78rem;
		white-space: nowrap;
		flex-shrink: 0;
		margin-top: auto;
		padding-top: 6px;
		border-top: 1px solid var(--rule);
	}

	.preview {
		font-size: 0.85rem;
		color: var(--ink-soft);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
		overflow-wrap: anywhere;
	}

	.pages.list { grid-template-columns: minmax(0, 1fr); gap: 7px; }
	.pages.list a { padding: 10px 38px 10px 42px; }
	.pages.list .drag-note { top: 5px; }
	.list .name { padding-right: 0; }
	.list .when { margin: 0; padding: 0; border: 0; }
	@media (min-width: 700px) {
		.pages.list a {
			display: grid;
			grid-template-columns: minmax(120px, 1fr) minmax(0, 1.7fr) max-content;
			align-items: center;
			column-gap: 18px;
		}
		.list .name { grid-column: 1; }
		.list .tags { grid-area: 2 / 1; }
		.list .preview { grid-area: 1 / 2 / span 2; }
		.list .when { grid-area: 1 / 3 / span 2; }
	}

	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		text-align: center;
		padding: 72px 20px;
		border: 1px solid var(--rule);
		border-radius: 16px;
		background: var(--surface);
		box-shadow: var(--shadow);
	}

	.empty h3 { font-size: 1.4rem; }
	.empty p { margin: 0 0 4px; }
</style>
