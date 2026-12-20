<script lang="ts">
	import { afterNavigate, beforeNavigate, goto, invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { onDestroy, untrack } from 'svelte';
	import BackToTop from '$lib/BackToTop.svelte';
	import { confirmAction } from '$lib/confirm.svelte';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import ListHead from '$lib/ListHead.svelte';
	import ListMaker from '$lib/ListMaker.svelte';
	import ListTitles from '$lib/ListTitles.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import SendList from '$lib/SendList.svelte';
	import Switch from '$lib/Switch.svelte';
	import { LIST_ABOUT_MOST, LIST_NAME_MOST, type ListedTitle, type ListPick } from '$lib/lists';

	/**
	 * One of your own lists (src/lib/server/myLists.ts), and where it's made: the same page with its
	 * name and words open to type in, and posters to pick from (ListMaker.svelte). Every change is kept
	 * at once; a new one (/lists/new) becomes a list with its first name or title.
	 */
	let { data } = $props();

	// Changed on the page at once; what the server has takes their place when everything is saved.
	let titles = $derived(data.titles);
	let list = $derived(data.list);
	const watched = $derived(titles.filter((t) => t.watched).length);
	const posters = $derived(titles.map((t) => t.poster).filter(Boolean).slice(0, 5));

	/** A list just made here, until its page has caught up. */
	let madeId = $state('');
	const id = $derived(list.id || madeId);

	let name = $state(untrack(() => data.list.name));
	let about = $state(untrack(() => data.list.about));
	const toEdit = untrack(() => page.url.searchParams.has('edit'));
	/** Open to change. A new or empty one opens like that. */
	let making = $state(untrack(() => !data.list.id || !data.titles.length || toEdit));
	/** Where the typing starts. */
	let startAt = $state<'name' | 'search'>(untrack(() => (data.list.id && !toEdit ? 'search' : 'name')));

	let sending = $state(false);
	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	let note = $state('');
	/** The title just taken out, and where it was, for Undo. */
	let removed = $state<{ title: ListedTitle; at: number } | null>(null);

	// Back or Forward to another list stays on this page: everything starts again for that one.
	let shownId = untrack(() => data.list.id);
	$effect(() => {
		const now = data.list.id;
		if (now === shownId) return;
		const made = now === madeId;
		shownId = now;
		if (made) return;
		untrack(() => {
			madeId = '';
			name = data.list.name;
			about = data.list.about;
			making = !now || !data.titles.length;
			startAt = now ? 'search' : 'name';
			removed = null;
			note = '';
		});
	});

	/* ------------------------------------------------ order, and hiding what's watched */

	const SORTS = [
		{ value: 'mine', label: 'My order' },
		{ value: 'title', label: 'Title A–Z' },
		{ value: 'newest', label: 'Newest first' },
		{ value: 'oldest', label: 'Oldest first' }
	];
	let sort = $state('mine');
	let hideWatched = $state(false);

	const shown = $derived.by(() => {
		const some = hideWatched ? titles.filter((t) => !t.watched) : [...titles];
		const year = (t: ListedTitle) => Number(t.year) || 0;
		if (sort === 'title') some.sort((a, b) => a.title.localeCompare(b.title));
		if (sort === 'newest') some.sort((a, b) => year(b) - year(a));
		if (sort === 'oldest') some.sort((a, b) => (year(a) || 9999) - (year(b) || 9999));
		return some;
	});
	const numbers = $derived(list.ranked ? new Map(titles.map((t, i) => [t.key, i + 1])) : null);
	/** Titles can be moved only where the whole list shows in your own order. */
	const canMove = $derived(sort === 'mine' && !hideWatched);

	/* ------------------------------------------------ back to the same spot after opening a title */

	const spot = $derived(`list-spot:${list.id}`);
	beforeNavigate(({ to }) => {
		if (to?.url.pathname === page.url.pathname) return;
		try { sessionStorage.setItem(spot, JSON.stringify({ y: window.scrollY, sort, hideWatched })); } catch {}
	});
	afterNavigate(({ from }) => {
		if (!from || !/^\/(title|entry|watch|manga|person)\b/.test(from.url.pathname)) return;
		try {
			const kept = JSON.parse(sessionStorage.getItem(spot) ?? 'null');
			if (!kept) return;
			if (SORTS.some((s) => s.value === kept.sort)) sort = kept.sort;
			hideWatched = kept.hideWatched === true;
			setTimeout(() => window.scrollTo(0, Number(kept.y) || 0), 0);
		} catch {}
	});

	/* ------------------------------------------------ keeping changes */

	const FAILED = "That couldn't be saved. Try again in a moment.";
	/** What a list is called when a title went in before it had a name. */
	const UNNAMED = 'New list';

	let left = false;
	onDestroy(() => (left = true));

	const ask = (path: string, method: string, body: unknown) =>
		fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
			.then(async (r) => ({ ok: r.ok, answer: await r.json().catch(() => null) }))
			.catch(() => ({ ok: false, answer: null }));

	/** Changes are sent one after another: a new list is made once, and quick clicks can't overtake each other. */
	let line: Promise<unknown> = Promise.resolve();
	let waiting = 0;

	function save(path: string, method: string, body: Record<string, unknown>): Promise<boolean> {
		note = '';
		waiting++;
		const turn = line.then(async () => {
			const fresh = !id;
			const { ok, answer } = fresh
				? // (Everything picked so far goes with it, its first title too.)
					await ask('/api/lists', 'POST', { name: list.name || UNNAMED, about: list.about, ranked: list.ranked, shared: list.shared, ...(path === '/titles' ? { title: body } : {}) })
				: await ask(`/api/lists/${id}${path}`, method, body);
			if (ok && fresh) {
				madeId = answer.id;
				if (!name.trim()) name = UNNAMED;
			}
			if (!ok) note = answer?.error ?? FAILED;
			return ok;
		});
		line = turn.finally(() => {
			if (--waiting === 0) void caughtUp();
		});
		return turn;
	}

	/** Everything is saved: the page shows what the server has (what your library says about new titles comes with it). */
	async function caughtUp() {
		if (left) return;
		if (madeId && !list.id) await goto(`/lists/${madeId}`, { replaceState: true, keepFocus: true, noScroll: true });
		else await invalidate('catalog:lists');
	}

	function change(fields: { name?: string; about?: string; ranked?: boolean; shared?: boolean }) {
		list = { ...list, ...fields };
		void save('', 'PATCH', fields);
	}

	function keepName() {
		const next = name.trim();
		// (Emptied: it keeps the name it had.)
		if (!next) name = list.name;
		else if (next !== list.name) change({ name: next });
	}
	function keepAbout() {
		const next = about.trim();
		if (next === list.about) return;
		// (Words alone don't make a list: they go with its first name or title.)
		if (id) change({ about: next });
		else list = { ...list, about: next };
	}

	function toggle(pick: ListPick) {
		const here = titles.find((t) => t.key === pick.key);
		if (here) return takeOut(here);
		removed = null;
		const type: ListedTitle['type'] = pick.type === 'manga' ? 'manga' : pick.type === 'movie' ? 'movie' : 'tv';
		const title = { key: pick.key, title: pick.title, year: String(pick.year ?? ''), type, poster: pick.poster ?? '' };
		titles = [...titles, { ...title, status: null, watched: false, entryId: null }];
		void save('/titles', 'POST', title);
	}

	function takeOut(title: ListedTitle) {
		const at = titles.findIndex((t) => t.key === title.key);
		titles = titles.filter((t) => t.key !== title.key);
		removed = { title, at };
		void save('/titles', 'DELETE', { key: title.key });
	}

	function putBack() {
		if (!removed) return;
		const { title, at } = removed;
		removed = null;
		titles = [...titles.slice(0, at), title, ...titles.slice(at)];
		const order = titles.map((t) => t.key);
		void save('/titles', 'POST', title);
		void save('', 'PATCH', { order });
	}

	function reorder(keys: string[]) {
		titles = keys.map((key) => titles.find((t) => t.key === key)).filter((t) => t !== undefined);
		// The old position is no longer meaningful once the order changed.
		removed = null;
		void save('', 'PATCH', { order: keys });
	}

	function openToChange(at: 'name' | 'search') {
		name = list.name;
		about = list.about;
		startAt = at;
		making = true;
	}

	async function done() {
		keepName();
		keepAbout();
		await line;
		if (!id) return goto('/orders');
		making = false;
		window.scrollTo(0, 0);
	}

	async function openSend() {
		await line;
		sending = true;
	}

	async function remove() {
		const yes = await confirmAction({ title: `Delete “${list.name || UNNAMED}”?`, message: 'The titles stay in your library. Only the list goes.', confirmLabel: 'Delete list' });
		if (!yes) return;
		await line;
		const { ok, answer } = await ask(`/api/lists/${id}`, 'DELETE', {});
		if (ok) await goto('/orders', { invalidateAll: true });
		else note = answer?.error ?? FAILED;
	}

	function openMenu(event: MouseEvent) {
		const items: MenuItem[] = [{ label: 'Delete list', danger: true, run: () => void remove() }];
		menu = { at: menuAt(event, items.length), items };
	}

	const startHere = (node: HTMLInputElement) => {
		if (startAt === 'name') node.focus();
	};
</script>

<svelte:head><title>{list.name || UNNAMED} · Catalog</title></svelte:head>

<BackToTop />

<a href="/orders" class="back faint">&larr; Watch list</a>

{#snippet edit()}
	<input
		class="name-box"
		type="text"
		maxlength={LIST_NAME_MOST}
		placeholder="Name your list"
		aria-label="Name"
		bind:value={name}
		onblur={keepName}
		onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
		use:startHere
	/>
	<textarea class="about-box" rows="1" maxlength={LIST_ABOUT_MOST} placeholder="About it (optional)" aria-label="About it (optional)" bind:value={about} onblur={keepAbout}></textarea>
	<div class="switches">
		<Switch on={list.ranked} text="Number the titles" onchange={(ranked) => (id ? change({ ranked }) : (list = { ...list, ranked }))} />
		<Switch on={list.shared ?? false} text="Every friend can see it" onchange={(shared) => (id ? change({ shared }) : (list = { ...list, shared }))} />
	</div>
{/snippet}

{#snippet plane()}
	<svg class="plane" viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" /></svg>
{/snippet}

<ListHead {list} {watched} {posters} count={titles.length} edit={making ? edit : undefined}>
	{#snippet who()}
		{#if !making}
			<span class="who">
				<svg viewBox="0 0 24 24" aria-hidden="true">
					{#if list.shared || data.sentTo}<circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.9c2 .8 3.2 2.5 3.5 5.1" />{:else}<rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />{/if}
				</svg>
				{#if list.shared}Friends can see it{:else if data.sentTo === 1}Sent to 1 friend{:else if data.sentTo}Sent to {data.sentTo} friends{:else}Only you can see it{/if}
			</span>
		{/if}
	{/snippet}
	{#snippet actions()}
		{#if making}
			<button type="button" class="btn btn-primary" onclick={done}>Done</button>
		{:else}
			<button type="button" class="btn btn-primary" onclick={() => openToChange('search')}>+ Add titles</button>
		{/if}
		<button type="button" class="btn" disabled={!titles.length} onclick={openSend}>{@render plane()}Send to friends</button>
		{#if !making}<button type="button" class="btn" onclick={() => openToChange('name')}>Edit</button>{/if}
		{#if id}
			<button type="button" class="btn dots" aria-label="More options" title="More options" onclick={openMenu}>
				<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
			</button>
		{/if}
	{/snippet}
</ListHead>

{#if list.shared && !data.online}
	<p class="aside">Friends see it once this Catalog is online: <a href="/settings/online">Settings → Online</a>.</p>
{:else if list.shared && !data.sharing}
	<p class="aside">Sharing with friends is off, so they can't see it: <a href="/settings/online">Settings → Online</a>.</p>
{/if}

{#if note}<p class="aside bad" role="alert">{note}</p>{/if}
{#if removed}
	<p class="aside" role="status"><span data-no-translate>{removed.title.title}</span>{' '}is out of the list. <button type="button" class="undo" onclick={putBack}>Undo</button></p>
{/if}

{#if making}
	{#key startAt}
		<ListMaker {titles} ranked={list.ranked} focus={startAt === 'search'} ontoggle={toggle} onorder={reorder} />
	{/key}
{:else if titles.length}
	<div class="controls">
		<SelectMenu options={SORTS} value={sort} ariaLabel="Order" onchange={(next) => (sort = next)} />
		<label class="toggle"><input type="checkbox" bind:checked={hideWatched} /> Hide watched</label>
	</div>
	{#if shown.length}
		<ListTitles
			items={shown}
			{numbers}
			onorder={canMove ? reorder : undefined}
			onremove={takeOut}
			onadded={(_item, ok) => (ok ? void invalidate('catalog:lists') : (note = FAILED))}
		/>
	{:else}
		<p class="muted">You've watched everything in this list.</p>
	{/if}
{:else}
	<div class="nothing">
		<h2>Nothing in it yet</h2>
		<p class="muted">Search here, or use Add to a list on any title's page or right-click menu.</p>
		<button type="button" class="btn btn-primary" onclick={() => openToChange('search')}>+ Add titles</button>
	</div>
{/if}

{#if sending}
	<SendList
		list={{ id, name: list.name || UNNAMED, count: titles.length, shared: list.shared }}
		onclose={() => { sending = false; void invalidate('catalog:lists'); }}
		onshare={(shared) => change({ shared })}
	/>
{/if}
{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}

<style>
	.back {
		display: inline-block;
		margin-bottom: 10px;
		font-size: 0.85rem;
	}

	/* The name and the words, typed right where they show. */
	.name-box,
	.about-box {
		display: block;
		box-sizing: border-box;
		padding: 2px 0 4px;
		border: 0;
		border-bottom: 2px solid color-mix(in srgb, currentColor 22%, transparent);
		border-radius: 0;
		background: none;
		color: inherit;
		box-shadow: none;
	}
	.name-box:focus,
	.about-box:focus {
		border-color: var(--accent);
		box-shadow: none;
	}
	.name-box {
		width: min(680px, 100%);
		margin: 4px 0 10px;
		font-family: var(--display);
		font-size: clamp(1.7rem, 4.4vw, 2.7rem);
		font-weight: 600;
		line-height: 1.15;
		letter-spacing: -0.01em;
	}
	.about-box {
		width: min(680px, 100%);
		min-height: 0;
		margin-bottom: 14px;
		border-bottom-width: 1px;
		font-size: 0.95rem;
		line-height: 1.5;
		resize: none;
		field-sizing: content;
	}
	.name-box::placeholder,
	.about-box::placeholder {
		color: inherit;
		opacity: 0.5;
	}
	.switches {
		display: flex;
		flex-wrap: wrap;
		gap: 10px 26px;
		margin-bottom: 12px;
	}

	.who {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.who svg,
	.plane {
		width: 16px;
		height: 16px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.dots {
		padding-inline: 10px;
	}
	.dots svg {
		width: 18px;
		height: 18px;
		fill: currentColor;
	}
	.btn:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.aside {
		margin: 0 0 14px;
		font-size: 0.88rem;
		color: var(--ink-soft);
	}
	.aside a,
	.undo {
		color: var(--accent);
	}
	.aside.bad {
		color: var(--warn);
	}
	.undo {
		padding: 0;
		border: none;
		background: none;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.controls {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px 18px;
		margin-bottom: 18px;
	}
	.toggle {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 0.88rem;
		color: var(--ink-soft);
		cursor: pointer;
	}

	.nothing {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		padding: 64px 20px;
		border: 1px dashed var(--rule-firm);
		border-radius: calc(var(--radius) + 4px);
		text-align: center;
	}
	.nothing h2 {
		font-size: 1.3rem;
	}
	.nothing p {
		margin: 0;
	}
</style>
