<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import CardRemove from '$lib/CardRemove.svelte';
	import InLibraryTick from '$lib/InLibraryTick.svelte';
	import { fitOnScreen } from '$lib/fitOnScreen';
	import { watchTypeOf } from '$lib/watchType';
	import MoreButton from '$lib/MoreButton.svelte';
	import { goto, invalidateAll, beforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { isWatched, statusLabel, sortBadge } from '$lib/constants';
	import { onMount, tick, untrack } from 'svelte';
	import { p } from '$lib/altText';
	import { addTitle, removeTitle, save } from '$lib/save.svelte';
	import { confirmAction } from '$lib/confirm.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import PosterPlaceholder from '$lib/PosterPlaceholder.svelte';
	import { nameMatches, searchKey } from '$lib/searchKey';
	import { titleFinder } from '$lib/titleFinder';
	import { shortDate } from '$lib/dates';

	type SharedTitle = {
		title: string;
		year: number | null;
		category: string;
		status: string;
		posterUrl: string | null;
		externalRating: number | null;
		externalVotes?: number | null;
		imdbRating: number | null;
		rtScore: number | null;
		metascore: number | null;
		runtimeMinutes?: number | null;
		boxOffice?: number | null;
		/** What makes a title one to open or add (not in files from before 2026-09). */
		source?: string;
		sourceId?: string;
		tags: string[];
		rating?: number | null;
		favorite?: boolean;
		notes?: string;
	};

	type Friend = { id: number; name: string; titlesCount: number; importedAt: string };

	type Mine = { id: number; title: string; year: number | null; source: string | null; sourceId: string | null; categorySlug: string; status: string };

	type Props = {
		/** Your own titles, to mark the ones you have too. */
		mine?: Mine[];
		altMode?: boolean;
		/** Friends' files as the page loaded them, so they show at once (then asked for again). */
		files?: Friend[] | null;
	};

	let { mine = [], altMode = false, files = null }: Props = $props();

	let friends = $state<Friend[]>(untrack(() => files ?? []));
	let activeFriend = $state<number | null>(null);
	let titles = $state<SharedTitle[]>([]);
	/** Shared titles left after the Hide manga / Hide anime switches. */
	const visibleTitles = $derived(titles.filter((t) => {
		const mango = /manga|webtoon|comics/i.test(t.category) || Boolean(t.sourceId?.startsWith('manga:'));
		const anime = !mango && (/anime/i.test(t.category) || t.source === 'anilist' || Boolean(t.sourceId?.startsWith('anilist:')));
		if (mango) return !page.data.hideManga;
		if (anime) return !page.data.hideAnime;
		return true;
	}));
	let loadingFriend = $state(false);
	let problem = $state('');

	let search = $state('');
	let category = $state('');
	let show = $state('no_planned');
	let sort = $state('title');

	const STORAGE_KEY = 'catalog-friends-state';

	function saveFriendsState() {
		try {
			sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ activeFriend, search, category, show, sort, scrollY: window.scrollY }));
		} catch {}
	}

	async function restoreFriendsState() {
		try {
			const s = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
			if (!s) return;
			if (s.search) search = s.search;
			if (s.category) category = s.category;
			if (s.show != null) show = s.show;
			if (s.sort) sort = s.sort;
			if (!friends.some((friend) => friend.id === s.activeFriend)) return;
			await loadFriend(s.activeFriend);
			if (!s.scrollY) return;
			await tick();
			window.scrollTo(0, s.scrollY);
		} catch {}
	}

	beforeNavigate(() => { saveFriendsState(); });

	let ctxMenu = $state<{ x: number; y: number; row: SharedTitle } | null>(null);
	/** Added from here during this visit, so the mark changes as you go. */
	let justAdded = $state<Record<string, { id: number; status: string }>>({});
	let justRemoved = $state<Set<string>>(new Set());
	let busy = $state<string | null>(null);

	const SORTS = [
		{ value: 'title', label: 'Title (A–Z)' },
		{ value: 'year', label: 'Newest release' },
		{ value: 'oldest', label: 'Oldest release' },
		{ value: 'rating', label: 'Their rating' },
		{ value: 'public', label: 'TMDB / AniList' },
		{ value: 'imdb', label: 'IMDb rating' },
		{ value: 'rt', label: 'Rotten Tomatoes' },
		{ value: 'metacritic', label: 'Metacritic' },
		{ value: 'votes', label: 'Most voted on' },
		{ value: 'runtime', label: 'Longest' },
		{ value: 'box', label: 'Box office' }
	];

	const SHOW = [
		{ value: 'no_planned', label: 'Watched only' },
		{ value: '', label: 'Everything' },
		{ value: 'new', label: "Only what I haven't seen" },
		{ value: 'both', label: "Only what we've both seen" },
		{ value: 'watchlist', label: 'What they want to watch' }
	];

	const keyOf = (row: SharedTitle) => row.source && row.sourceId ? `${row.source}:${row.sourceId}` : `title:${searchKey(row.title)}`;

	const findMine = $derived(titleFinder(mine));

	/** Your own entry of a title of theirs, if you have it. */
	function mineOf(row: SharedTitle): { id: number; status: string } | null {
		const key = keyOf(row);
		if (justRemoved.has(key)) return null;
		return justAdded[key] ?? findMine({ ...row, categorySlug: row.category?.toLowerCase() }) ?? null;
	}

	const onTheirWatchlist = (row: SharedTitle) => row.status === 'planned' || row.status === 'want to watch';

	async function removeFromLibrary(row: SharedTitle) {
		const id = mineOf(row)?.id;
		if (!id) return;
		const key = keyOf(row);
		const back = () => (justRemoved = new Set([...justRemoved].filter((one) => one !== key)));
		if (await removeTitle(id, row.title, back)) justRemoved = new Set([...justRemoved, key]);
	}

	function sortValue(row: SharedTitle, by: string): number | null {
		switch (by) {
			case 'year': case 'oldest': return row.year ?? null;
			case 'rating': return row.rating ?? null;
			case 'public': return row.externalRating ?? null;
			case 'imdb': return row.imdbRating ?? null;
			case 'rt': return row.rtScore ?? null;
			case 'metacritic': return row.metascore ?? null;
			case 'votes': return row.externalVotes ?? null;
			case 'runtime': return row.runtimeMinutes ?? null;
			case 'box': return row.boxOffice ?? null;
			default: return null;
		}
	}

	const categories = $derived([...new Set(visibleTitles.map((t) => t.category))]);

	const rows = $derived.by(() => {
		const kept = visibleTitles
			.map((title) => {
				const entry = mineOf(title);
				return { ...title, entry: entry?.id ?? null, seen: isWatched(entry?.status) };
			})
			.filter((row) =>
				(!category || row.category === category) &&
				(show !== 'new' || !row.seen) &&
				(show !== 'both' || (row.seen && !onTheirWatchlist(row))) &&
				(show !== 'no_planned' || !onTheirWatchlist(row)) &&
				(show !== 'watchlist' || onTheirWatchlist(row)) &&
				nameMatches(row.title, search)
			);

		if (sort === 'title') return kept.sort((a, b) => a.title.localeCompare(b.title));
		// (Titles without a value go last whichever way round it is.)
		const ascending = sort === 'oldest';
		return kept.sort((a, b) => {
			const left = sortValue(a, sort);
			const right = sortValue(b, sort);
			if (left == null && right == null) return a.title.localeCompare(b.title);
			if (left == null) return 1;
			if (right == null) return -1;
			if (left === right) return a.title.localeCompare(b.title);
			return ascending ? left - right : right - left;
		});
	});

	const overlap = $derived(visibleTitles.filter((title) => !onTheirWatchlist(title) && isWatched(mineOf(title)?.status)).length);

	async function loadFriends() {
		try {
			const resp = await fetch('/api/shared');
			if (resp.ok) friends = (await resp.json()).catalogs;
		} catch {}
	}

	let friendAsked = 0;

	async function loadFriend(id: number) {
		const asked = ++friendAsked;
		loadingFriend = true;
		activeFriend = id;
		// (The last friend's titles must not sit under this one's name while it loads, or if it fails.)
		titles = [];
		try {
			const resp = await fetch(`/api/shared?id=${id}`);
			if (resp.ok) {
				const data = await resp.json();
				if (asked !== friendAsked || activeFriend !== id) return;
				titles = data.titles;
			}
		} catch {} finally { if (asked === friendAsked && activeFriend === id) loadingFriend = false; }
	}

	/** Renaming a friend: the box beside their chip, open while this is their id. */
	let renaming = $state<number | null>(null);
	let newName = $state('');

	function startRename(id: number) {
		renaming = id;
		newName = friends.find((f) => f.id === id)?.name ?? '';
		tick().then(() => document.querySelector<HTMLInputElement>('.rename-input')?.select());
	}

	async function saveRename() {
		const id = renaming;
		const name = newName.trim();
		renaming = null;
		if (!id || !name) return;
		if (await save('/api/shared', { id, name }, 'PATCH')) friends = friends.map((f) => (f.id === id ? { ...f, name } : f));
	}

	async function removeFriend(id: number) {
		if (!(await confirmAction({ title: `Remove "${active?.name}"?`, confirmLabel: 'Remove' }))) return;
		if (!(await save(`/api/shared?id=${id}`, {}, 'DELETE'))) return;
		friends = friends.filter((f) => f.id !== id);
		if (activeFriend === id) { activeFriend = null; titles = []; }
		invalidateAll();
	}

	async function importFile(file: File) {
		problem = '';
		const text = await file.text();
		let shared: { catalogShare?: unknown; titles?: unknown } | null = null;
		try {
			shared = JSON.parse(text);
		} catch {}
		if (!shared?.catalogShare || !Array.isArray(shared.titles)) {
			problem = 'Not a shared library. Ask them for the file from Settings → Library → Share.';
			return;
		}
		const added = await fetch('/api/shared', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: text
		})
			.then((resp) => (resp.ok ? (resp.json() as Promise<{ id: number }>) : null))
			.catch(() => null);
		if (!added) {
			problem = "Couldn't add it. Try again.";
			return;
		}
		await loadFriends();
		loadFriend(added.id);
		invalidateAll();
		// Their file says what they call themselves; offer to call them something else.
		startRename(added.id);
	}

	const link = (row: SharedTitle) =>
		row.source && row.sourceId
			? `/title/${row.source}/${encodeURIComponent(row.sourceId)}?back=${encodeURIComponent('/?cat=friends')}`
			: null;

	function onCardContext(e: MouseEvent, row: SharedTitle) {
		e.preventDefault();
		const x = Math.min(e.clientX, window.innerWidth - 200);
		const y = Math.min(e.clientY, window.innerHeight - 220);
		ctxMenu = { x, y, row };
	}

	function closeCtx() { ctxMenu = null; }

	async function add(row: SharedTitle, status: string) {
		if (!row.source || !row.sourceId) return;
		const key = keyOf(row);
		busy = key;
		const id = await addTitle(row.source, row.sourceId, status);
		busy = null;
		if (id === null) return;
		justAdded = { ...justAdded, [key]: { id, status } };
		justRemoved = new Set([...justRemoved].filter((one) => one !== key));
	}

	onMount(async () => {
		await loadFriends();
		await restoreFriendsState();
		// (With one friend's file there's nothing to pick.)
		if (activeFriend === null && friends.length === 1) loadFriend(friends[0].id);
	});

	const active = $derived(friends.find((f) => f.id === activeFriend));
	/** The day their file was opened here. */
	const sharedOn = $derived(active ? shortDate(active.importedAt) : '');
	const clickable = $derived(visibleTitles.some((title) => title.source && title.sourceId));
</script>

{#if friends.length === 0 && !activeFriend}
	<!-- Small on purpose: friends online (above) do this by themselves; a file is for someone who isn't. -->
	<div class="file-line">
		<span class="faint">{altMode ? p("A friend's catalog file, from Settings → Library → Share:") : "A friend's catalog file, from Settings → Library → Share:"}</span>
		<label class="file-button">
			<input type="file" accept="application/json,.json" onchange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) importFile(f); }} />
			{altMode ? p('Open a file') : 'Open a file'}
		</label>
		{#if problem}
			<p class="msg bad" role="alert">{problem}</p>
		{/if}
	</div>
{:else}
	<div class="friends-header">
		<div class="friend-picker">
			{#each friends as friend (friend.id)}
				<button
					type="button"
					class="friend-chip"
					class:active={activeFriend === friend.id}
					onclick={() => loadFriend(friend.id)}
				>
					<span data-no-translate>{friend.name}</span>
					<span class="friend-count">{activeFriend === friend.id ? visibleTitles.length : friend.titlesCount}</span>
				</button>
			{/each}

			<label class="friend-chip add-chip">
				<input type="file" accept="application/json,.json" onchange={(e) => { const f = e.currentTarget.files?.[0]; if (f) importFile(f); e.currentTarget.value = ''; }} />
				<Icon name="plus" size={13} /> Add
			</label>
		</div>

		{#if activeFriend}
			<span class="friend-actions">
				{#if renaming === activeFriend}
					<form class="rename" onsubmit={(e) => { e.preventDefault(); saveRename(); }}>
						<input class="rename-input" bind:value={newName} maxlength="60" aria-label="Their name" />
						<button type="submit" class="btn tiny">Save</button>
						<button type="button" class="btn tiny" onclick={() => (renaming = null)}>Cancel</button>
					</form>
				{:else}
					<button type="button" class="btn tiny" onclick={() => startRename(activeFriend!)}>Rename</button>
					<button type="button" class="btn btn-danger tiny" onclick={() => removeFriend(activeFriend!)}>Remove {active?.name}</button>
				{/if}
			</span>
		{/if}
	</div>

	{#if problem}
		<p class="msg bad" role="alert">{problem}</p>
	{/if}

	{#if loadingFriend}
		<p class="muted">Loading…</p>
	{:else if activeFriend && visibleTitles.length > 0}
		<p class="muted tabular friend-stats">
			{visibleTitles.length} titles · {overlap} you've also seen · shared {sharedOn}
		</p>
		{#if !clickable}
			<p class="msg" role="status">
				This file came from an older Catalog, so its titles can't be opened or added. Ask them to share it again from a current version.
			</p>
		{/if}

		<div class="filter-bar">
			<input type="search" placeholder="Search their titles…" bind:value={search} />
			<SelectMenu
				ariaLabel="Category"
				value={category}
				options={[{ value: '', label: 'Every category' }, ...categories.map((one) => ({ value: one, label: one }))]}
				onchange={(next) => (category = next)}
			/>
			<SelectMenu
				ariaLabel="Which titles"
				value={show}
				options={SHOW}
				onchange={(next) => (show = next as typeof show)}
			/>
			<SelectMenu
				ariaLabel="Sort by"
				value={sort}
				options={SORTS}
				onchange={(next) => (sort = next as typeof sort)}
			/>
		</div>

		{#if rows.length === 0}
			<p class="empty muted">Nothing matches.</p>
		{:else}
			<ul class="grid">
				{#each rows as row, index (keyOf(row) + index)}
					<li class="card has-more" class:mine={row.entry} oncontextmenu={(e) => onCardContext(e, row)}>
						{#if link(row)}
							<a href={link(row)} class="card-link" aria-label={row.title}></a>
						{/if}
						<div class="poster">
							{#if row.posterUrl}
								<img src={row.posterUrl} alt="" loading="lazy" />
							{:else}
								<PosterPlaceholder title={row.title} />
							{/if}
							{#if row.entry}<InLibraryTick />{/if}
							<MoreButton onopen={(e) => onCardContext(e, row)} top={row.entry ? 36 : 6} />
							{#if row.entry}
								<CardRemove onremove={() => removeFromLibrary(row)} />
							{/if}
						</div>

						<span class="name" data-no-translate>{row.title}</span>

						<p class="sub faint tabular">
							{row.year ?? '—'}{#if row.status !== 'completed'}&nbsp;· {statusLabel(row.status)}{/if}
						</p>

						<p class="scores tabular">
							{#if sort !== 'rating' && sortBadge(row, sort)}
								<span class="sorted">{sortBadge(row, sort)}</span>
							{/if}
							{#if row.rating != null}
								<span class="theirs" title="Their rating">{row.rating}/10</span>
							{/if}
							{#if row.imdbRating != null && sort !== 'imdb'}
								<span class="faint">IMDb {row.imdbRating.toFixed(1)}</span>
							{:else if row.externalRating != null && sort !== 'public' && sort !== 'imdb'}
								<span class="faint">{row.externalRating.toFixed(1)}</span>
							{/if}
							{#if row.favorite}<span class="star" title="A favorite of theirs"><Icon name="star" size="1em" filled /></span>{/if}
						</p>

						{#if row.notes}
							<p class="note" data-no-translate>{row.notes}</p>
						{/if}

						{#if justAdded[keyOf(row)] && row.entry}
							<a class="added" href="/entry/{row.entry}">Added <Icon name="arrow-right" size="1em" inline /></a>
						{:else if row.entry}
							<span class="added faint">Already yours</span>
						{:else if row.source && row.sourceId}
							<div class="actions">
								<button type="button" class="btn tiny" disabled={busy === keyOf(row)} onclick={() => add(row, 'completed')}>
									<Icon name="check" size="1em" /> Seen it
								</button>
								<button type="button" class="btn tiny" disabled={busy === keyOf(row)} onclick={() => add(row, 'planned')}>
									Want to watch
								</button>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	{:else if activeFriend && titles.length}
		<p class="muted">The titles in this catalog are hidden by your settings.</p>
	{:else if activeFriend}
		<p class="muted">This catalog is empty.</p>
	{:else}
		<p class="muted">Pick a friend above to see their library.</p>
	{/if}
{/if}

{#if ctxMenu}
	{@const entry = mineOf(ctxMenu.row)?.id}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="ctx-backdrop" onclick={closeCtx} oncontextmenu={(e) => { e.preventDefault(); closeCtx(); }}></div>
	<div class="ctx-menu" use:fitOnScreen style="left: {ctxMenu.x}px; top: {ctxMenu.y}px;">
		{#if link(ctxMenu.row)}
			<button type="button" onclick={() => {
				const r = ctxMenu!.row;
				const t = watchTypeOf({ categoryName: r.category, sourceId: r.sourceId });
				goto(`/watch?title=${encodeURIComponent(r.title)}&type=${t}${r.year ? `&year=${r.year}` : ''}&auto=1`);
				closeCtx();
			}}>Watch</button>
			<button type="button" onclick={() => { goto(link(ctxMenu!.row)!); closeCtx(); }}>View details</button>
			<hr />
		{/if}
		{#if entry}
			<button type="button" onclick={() => { goto(`/entry/${entry}`); closeCtx(); }}>View entry</button>
			<hr />
			<button type="button" class="ctx-danger" onclick={() => { removeFromLibrary(ctxMenu!.row); closeCtx(); }}>Remove from library</button>
		{:else if ctxMenu.row.source && ctxMenu.row.sourceId}
			<button type="button" onclick={() => { add(ctxMenu!.row, 'completed'); closeCtx(); }}>Add as completed</button>
			<button type="button" onclick={() => { add(ctxMenu!.row, 'watching'); closeCtx(); }}>Add as watching</button>
			<button type="button" onclick={() => { add(ctxMenu!.row, 'planned'); closeCtx(); }}>Add to Want to watch</button>
		{/if}
	</div>
{/if}

<style>
	/* No friends' files yet: one quiet line with a small button. */
	.file-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		font-size: var(--text-sm);
	}

	.file-button {
		position: relative;
		cursor: pointer;
		padding: 4px 10px;
		border: 1px solid var(--rule);
		border-radius: var(--radius-sm);
		color: var(--accent);
	}

	.file-button:hover {
		border-color: var(--accent);
	}

	.file-button input {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
	}

	.friend-actions { display: flex; gap: 6px; align-items: center; }
	.rename { display: flex; gap: 6px; align-items: center; }
	.rename-input { width: 160px; padding: 4px 8px; font-size: var(--text-sm); }

	.friends-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		margin-bottom: 14px;
	}

	.friend-picker {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}

	.friend-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 14px;
		border-radius: 100px;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink-soft);
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.friend-chip:hover { border-color: var(--accent); color: var(--ink); }
	.friend-chip.active { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 600; }

	.friend-count { font-size: var(--text-2xs); opacity: 0.65; }

	.add-chip { border-style: dashed; }
	.add-chip input { position: absolute; width: 1px; height: 1px; opacity: 0; }
	.add-chip:hover { border-color: var(--accent); color: var(--accent); }

	.friend-stats { margin: 0 0 12px; font-size: var(--text-sm); }

	.grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(calc(150px * var(--poster-scale, 1)), 1fr));
		gap: 24px 16px;
	}

	.card { position: relative; }

	.card-link {
		position: absolute;
		inset: 0;
		z-index: 1;
	}

	.poster {
		position: relative;
		display: grid;
		place-items: center;
		aspect-ratio: 2 / 3;
		background: var(--surface-2);
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		overflow: hidden;
		margin-bottom: 7px;
	}

	.poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.card:hover .poster { border-color: var(--accent); }
	.mine .poster img { opacity: 0.45; }

	.name {
		font-size: var(--text-md);
		font-weight: 600;
		line-height: 1.3;
		overflow-wrap: anywhere;
	}

	.card:hover .name { color: var(--accent); }
	.sub { font-size: var(--text-xs); margin: 2px 0 0; }

	.scores {
		font-size: var(--text-xs);
		margin: 2px 0 0;
		display: flex;
		gap: 8px;
		align-items: baseline;
		flex-wrap: wrap;
	}

	.sorted { color: var(--ink); font-weight: 600; }
	.theirs { color: var(--accent); font-weight: 600; }
	.star { color: var(--accent); }

	.note {
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--ink-soft);
		margin: 5px 0 0;
		padding-left: 8px;
		border-left: 2px solid var(--rule-firm);
		white-space: pre-wrap;
	}

	.actions {
		position: relative;
		z-index: 2;
		display: flex;
		gap: 6px;
		margin-top: 6px;
	}

	.tiny { font-size: var(--text-2xs); padding: 4px 9px; }

	.added {
		display: inline-block;
		margin-top: 6px;
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--good);
		position: relative;
		z-index: 2;
	}

	.msg { border: 1px solid var(--rule-firm); border-radius: var(--radius-sm); padding: 9px 13px; margin: 0 0 16px; font-size: var(--text-sm); background: var(--surface); }
	.bad { background: var(--accent-bg); border-color: var(--accent); color: var(--accent); }

</style>
