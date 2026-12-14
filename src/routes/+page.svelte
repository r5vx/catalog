<script lang="ts">
	import { fitOnScreen } from '$lib/fitOnScreen';
	import { posterSrcset, POSTER_SIZES } from '$lib/poster';
	import { watchTypeOf } from '$lib/watchType';
	import MoreButton from '$lib/MoreButton.svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { withBack } from '$lib/back';
	import ContinueCard from '$lib/ContinueCard.svelte';
	import { STATUSES, statusLabel, sortBadge, KEPT_FILTERS } from '$lib/constants';
	import { whenText } from '$lib/airs';
	import SortPicker from '$lib/SortPicker.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';

	/** "S2E6" or "Ch. 12": how far a show or manga's been watched/read, for its card. */
	const reachedOf = (entry: { lastSeason?: number | null; lastEpisode?: number | null; chapterLabel?: string | null }) =>
		entry.chapterLabel
			? entry.chapterLabel
			: entry.lastSeason == null && entry.lastEpisode == null
				? ''
				: `${entry.lastSeason != null ? `S${entry.lastSeason}` : ''}${entry.lastEpisode != null ? `E${entry.lastEpisode}` : ''}`;
	import { onMount, untrack } from 'svelte';
	import { navigating, page } from '$app/state';
	import { rememberLibrary } from '$lib/nav';
	import CategoryTabs from '$lib/CategoryTabs.svelte';
	import LibraryHeader from '$lib/LibraryHeader.svelte';
	import WrappedCard from '$lib/WrappedCard.svelte';
	import FillingIn from '$lib/FillingIn.svelte';
	import TagFilter from '$lib/TagFilter.svelte';
	import FriendsView from '$lib/FriendsView.svelte';
	import OnlineFriends from '$lib/OnlineFriends.svelte';
	import FriendsFeed from '$lib/FriendsFeed.svelte';
	import { p } from '$lib/altText';
	import { canList, pickLists } from '$lib/listBox.svelte';
	import { mangaListKeyFrom } from '$lib/lists';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const pm = $derived((data as any).altMode as boolean);

	/*
	 * The first rows of covers at once, and the rest right after, a few at a time between other work:
	 * a library of 471 took over 2 seconds to open on a phone, all of it before the first cover showed
	 * (2026-12-12). Only when it's opened by a link. Going Back, or back from Settings, lands where the
	 * page was scrolled to, so all of them are there from the start.
	 */
	const FIRST_CARDS = 72;
	const MORE_CARDS = 48;
	let cards = $state(untrack(() => navigating.type === 'popstate' || navigating.type === 'goto') ? Infinity : FIRST_CARDS);
	const entriesShown = $derived(cards >= data.entries.length ? data.entries : data.entries.slice(0, cards));
	onMount(() => {
		const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 30));
		const stop = window.cancelIdleCallback ?? window.clearTimeout;
		let waiting = 0;
		const more = () => {
			cards += MORE_CARDS;
			waiting = cards < data.entries.length ? idle(more) : 0;
			// (All there: a longer list after this, another tab or fewer filters, shows whole.)
			if (!waiting) cards = Infinity;
		};
		waiting = idle(more);
		return () => stop(waiting);
	});

	// The current filters live in the URL, so every view you land on is a link
	// you can bookmark or send to yourself.
	// A remembered choice that's cleared stays in the address empty, so the server knows
	// it was cleared on purpose rather than left out.
	const kept = (key: string) => (KEPT_FILTERS as readonly string[]).includes(key);

	function setParam(key: string, value: string) {
		const params = new URLSearchParams(window.location.search);
		if (value || kept(key)) params.set(key, value);
		else params.delete(key);
		goto(`?${params.toString()}`, { keepFocus: true, noScroll: true });
	}

	/** Tag filters are multi-value, so they replace all `tag` params at once. */
	function setTags(ids: number[]) {
		const params = new URLSearchParams(window.location.search);
		params.delete('tag');
		for (const id of ids) params.append('tag', String(id));
		if (ids.length === 0) params.set('tag', '');
		goto(`?${params.toString()}`, { keepFocus: true, noScroll: true });
	}

	let searchValue = $state(data.filters.q || '');
	let searchEl = $state<HTMLInputElement | null>(null);
	let searchTimer: ReturnType<typeof setTimeout>;

	function onSearch() {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => setParam('q', searchValue), 200);
	}

	$effect(() => {
		const q = data.filters.q || '';
		if (searchEl && document.activeElement !== searchEl) {
			searchValue = q;
		}
	});

	// Keep the current view so other pages can send you back to it.
	$effect(() => {
		rememberLibrary(page.url.search);
	});

	// The filters shown are remembered for next time (see keptView in +page.server.ts).
	$effect(() => {
		const view = data.rememberView;
		if (view === null || view === undefined) return;
		fetch('/api/library-view', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ view })
		}).catch(() => {});
	});

	const hasSearchOrFilter = $derived(
		Boolean(data.filters.q || data.filters.status || data.filters.tags.length > 0 || data.filters.yearFrom || data.filters.yearTo)
	);
	const isFiltered = $derived(
		Boolean(hasSearchOrFilter || data.filters.cat)
	);

	/** The filters narrowing the library, in words ("Want to watch", "Comedy", "2010–2019"). */
	const narrowedBy = $derived(
		[
			data.filters.status ? statusLabel(data.filters.status) : '',
			...data.tags.filter((tag) => data.filters.tags.includes(tag.id)).map((tag) => tag.name),
			data.filters.yearFrom || data.filters.yearTo ? `${data.filters.yearFrom ?? '…'}–${data.filters.yearTo ?? '…'}` : ''
		].filter(Boolean)
	);

	let dismissed = $state<Set<string>>(new Set());

	/** Where a Continue Watching card opens: the player at its place, or a sports replay itself. */
	const resumeHref = (item: { title: string; type: string; season: number; episode: number; href?: string; releaseYear?: string }) =>
		item.href ?? `/watch?title=${encodeURIComponent(item.title)}&type=${item.type}&auto=1${item.releaseYear ? `&year=${encodeURIComponent(item.releaseYear)}` : ''}${item.type === 'tv' ? `&resume_s=${item.season}&resume_e=${item.episode}` : ''}`;
	const continueItems = $derived(
		(data.continueWatching ?? [])
			.filter((w) => w.title && !dismissed.has(`${w.title}:${w.type}`))
			.filter((w, i, arr) => arr.findIndex(x => x.title === w.title && x.type === w.type) === i)
	);

	/** The "New episode" mark goes; the show stays, at the new episode. */
	async function dismissNew(title: string) {
		await fetch('/api/watch/caught-up', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ title, dismiss: true })
		});
		invalidateAll();
	}

	async function removeContinue(title: string, type: string) {
		dismissed = new Set([...dismissed, `${title}:${type}`]);
		// Hide only — deleting here wiped every episode's green tick for the show.
		await fetch(`/api/watch/progress?title=${encodeURIComponent(title)}&type=${type}&hide=1`, { method: 'DELETE' });
		// The sidebar's Continue Watching count, too.
		invalidateAll();
	}

	async function markCompleted(entryId: number | null, title: string, type: string, posterUrl?: string | null) {
		if (!entryId) {
			const categorySlug = type === 'movie' ? 'movies' : 'tv';
			const result = {
				key: `manual:${title}`, source: 'tmdb' as const, sourceId: '',
				title, altTitle: null, year: null, posterUrl: posterUrl || null,
				overview: null, categorySlug, confident: true, kind: type === 'movie' ? 'Movie' : 'TV',
				episodesTotal: null, runtimeMinutes: null, externalRating: null, externalVotes: null,
				popularity: 0
			};
			const resp = await fetch('/api/entries', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ result, status: 'completed' })
			});
			if (resp.ok) removeContinue(title, type);
			invalidateAll();
			return;
		}
		await fetch('/api/entries', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: entryId, action: 'complete' })
		});
		removeContinue(title, type);
	}

	async function markRewatched(entryId: number, title: string, type: string) {
		await fetch('/api/entries', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: entryId, action: 'rewatch' })
		});
		removeContinue(title, type);
	}

	/* --------------------------------------------------------------- watching context menu */

	let cwCtx = $state<{ x: number; y: number; item: typeof continueItems[0] } | null>(null);

	function onWatchingContext(e: MouseEvent, item: typeof continueItems[0]) {
		e.preventDefault();
		cwCtx = { x: e.clientX, y: e.clientY, item };
	}

	function closeCwCtx() { cwCtx = null; }

	/* --------------------------------------------------------------- context menu */

	let ctxMenu = $state<{ x: number; y: number; entry: typeof data.entries[0] } | null>(null);
	let hiddenTokens = $state<string[]>([]);
	$effect(() => {
		hiddenTokens = data.hiddenTokens ?? [];
	});
	function normTitleToken(title: string): string {
		return title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
	}
	function isEntryHidden(title: string, key?: string | null): boolean {
		const norm = normTitleToken(title);
		if (norm && hiddenTokens.includes(`t:${norm}`)) return true;
		if (key && hiddenTokens.includes(`k:${key.toLowerCase()}`)) return true;
		return false;
	}
	async function toggleHideFromFriends(title: string, key?: string | null) {
		const hidden = !isEntryHidden(title, key);
		const norm = normTitleToken(title);
		const next = new Set(hiddenTokens);
		for (const tok of [norm ? `t:${norm}` : '', key ? `k:${key.toLowerCase()}` : ''].filter(Boolean)) {
			if (hidden) next.add(tok);
			else next.delete(tok);
		}
		hiddenTokens = [...next];
		await fetch('/api/online', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'hideTitle', title, key: key ?? undefined, hidden })
		}).catch(() => {});
	}

	function onEntryContext(e: MouseEvent, entry: typeof data.entries[0]) {
		e.preventDefault();
		ctxMenu = { x: e.clientX, y: e.clientY, entry };
	}

	function closeCtx() { ctxMenu = null; }

	/** "Add to a list…": the box opens where the menu was. */
	function addCtxToList(key: string) {
		const { x, y, entry } = ctxMenu!;
		pickLists({ key, title: entry.title, year: entry.year, type: entry.id < 0 ? 'manga' : watchTypeOf(entry), poster: entry.posterUrl }, { x, y });
		closeCtx();
	}

	async function ctxMarkCompleted() {
		if (!ctxMenu) return;
		await fetch('/api/entries', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: ctxMenu.entry.id, action: 'complete' })
		});
		closeCtx();
		invalidateAll();
	}

	async function ctxRewatch() {
		if (!ctxMenu) return;
		await fetch('/api/entries', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: ctxMenu.entry.id, action: 'rewatch' })
		});
		closeCtx();
		invalidateAll();
	}

	async function ctxDelete() {
		if (!ctxMenu) return;
		await removeEntry(ctxMenu.entry.id);
		closeCtx();
	}

	async function removeManga(title: string) {
		await fetch('/api/manga', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ title })
		}).catch(() => {});
		invalidateAll();
	}

	async function removeEntry(id: number) {
		await fetch('/api/entries', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id })
		});
		invalidateAll();
	}
</script>

<!-- Its own title: the window would otherwise keep the last page's (She-Hulk · Catalog after backing out). -->
<svelte:head><title>{pm ? p('alt:Catalog') : 'Catalog'}</title></svelte:head>

<LibraryHeader
	categories={data.categories}
	countByCategory={data.countByCategory}
	total={data.total}
	mangaStats={data.mangaStats}
	completed={data.completed}
	completedByCategory={data.completedByCategory}
	posters={data.tilePosters}
	altMode={pm}
/>

{#if data.wrapped}<div class="wrapped-here"><WrappedCard offer={data.wrapped} /></div>{/if}

<CategoryTabs
	categories={data.categories}
	countByCategory={data.countByCategory}
	total={data.total}
	noteCount={data.noteCount}
	watchingCount={continueItems.length}
	friendCount={data.friendCount}
	active={data.filters.cat}
	altMode={pm}
/>

{#if data.filters.cat === 'watching'}
	{#if continueItems.length === 0}
		<div class="empty">
			<h2>{pm ? p('alt:Nothing here yet') : 'Nothing here yet'}</h2>
			<p class="muted">{pm ? p('alt:Start watching something and it will appear here.') : 'Start watching something and it will appear here.'}</p>
		</div>
	{:else}
		<ul class="grid">
			{#each continueItems as item (`${item.title}:${item.type}`)}
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<li class="watching-item" oncontextmenu={(e) => onWatchingContext(e, item)}>
					<ContinueCard {item} href={resumeHref(item)} />
					{#if item.newEpisode}
						<div class="new-badge">
							New episode
							<button type="button" title="Dismiss" aria-label="Dismiss" onclick={() => dismissNew(item.title)}>&times;</button>
						</div>
					{/if}
					<div class="watching-actions">
						{#if item.type === 'replay' || item.needsRelease}
							<!-- A sports replay: nothing to mark in the library. -->
						{:else if item.entryId && item.entryStatus === 'completed'}
							<button
								type="button"
								class="watching-action"
								title="Rewatched +1"
								onclick={() => markRewatched(item.entryId!, item.title, item.type)}
							>↻</button>
						{:else}
							<button
								type="button"
								class="watching-action"
								title="Mark completed"
								onclick={() => markCompleted(item.entryId, item.title, item.type, item.posterUrl)}
							>✓</button>
						{/if}
						<button
							type="button"
							class="watching-action"
							title="More options"
							aria-label="More options"
							onclick={(e) => onWatchingContext(e, item)}
						>
							<svg viewBox="0 0 16 4" width="12" height="4" fill="currentColor" aria-hidden="true">
								<circle cx="2" cy="2" r="1.6" /><circle cx="8" cy="2" r="1.6" /><circle cx="14" cy="2" r="1.6" />
							</svg>
						</button>
						<button
							type="button"
							class="watching-dismiss"
							title="Remove"
							onclick={() => removeContinue(item.title, item.type)}
						>&times;</button>
					</div>
				</li>
			{/each}
		</ul>
	{/if}
{:else if data.filters.cat === 'friends'}
	<OnlineFriends initial={data.friendsStart} />
	{#if data.friendsStart?.online}<FriendsFeed start={data.friendsStart.activity} startSize={data.friendsStart.feedSize} startPeople={data.friendsStart.feedPeople} />{/if}
	<FriendsView owned={new Set(data.ownedKeys)} ownedMap={data.ownedMap} altMode={pm} files={data.friendsStart?.files ?? null} />
{:else}
	<FillingIn />

	<div class="toolbar">
		<input
			type="search"
			id="search"
			placeholder={pm ? p('alt:Search titles and notes…') : "Search titles and notes…"}
			bind:this={searchEl}
			bind:value={searchValue}
			oninput={onSearch}
			aria-label={pm ? p('alt:Search your library') : "Search your library"}
		/>

		{#if data.hasTags}
			<TagFilter
				tags={data.tags}
				selected={data.filters.tags}
				onchange={setTags}
				yearFrom={data.filters.yearFrom}
				yearTo={data.filters.yearTo}
				onyearchange={(from, to) => {
					const params = new URLSearchParams(window.location.search);
					params.set('yearFrom', from || '');
					params.set('yearTo', to || '');
					goto(`?${params.toString()}`, { keepFocus: true, noScroll: true });
				}}
			/>
		{/if}

		<SelectMenu
			id="status"
			ariaLabel="Filter by status"
			options={[{ value: '', label: 'Any status' }, ...STATUSES.map((s) => ({ value: s.value, label: s.label }))]}
			value={data.filters.status}
			onchange={(next) => setParam('status', next)}
		/>

		<SortPicker
			value={data.filters.sort}
			hidden={data.hiddenSorts}
			onchange={(next) => setParam('sort', next)}
		/>
	</div>

	<!-- A status, tag or year filter on: said plainly, with the way out (a status picked once and
	     forgotten hid a friend's new titles, 2026-11-16). -->
	{#if narrowedBy.length && data.entries.length > 0}
		<p class="narrowed">
			Showing only {narrowedBy.join(' · ')}
			<a href="/?status=&tag=&yearFrom=&yearTo={data.filters.cat ? `&cat=${data.filters.cat}` : ''}">Show everything</a>
		</p>
	{/if}

	{#if data.entries.length === 0}
		<div class="empty">
			{#if hasSearchOrFilter}
				<h2>Nothing matches</h2>
				<p class="muted">Try a different search, or clear the filters.</p>
				<a href="/?status=&tag=&yearFrom=&yearTo={data.filters.cat ? `&cat=${data.filters.cat}` : ''}" class="btn">Clear filters</a>
			{:else if data.filters.cat}
				<h2>Nothing here yet</h2>
				<p class="muted">Titles you watch, read, or add to this shelf will appear here.</p>
				<a href="/browse" class="btn action-chip">Browse Catalog</a>
			{:else}
				<h2>{pm ? p('alt:Your library is empty') : 'Your library is empty'}</h2>
				<p class="muted">{pm ? p('alt:Films, shows, anime, and manga you watch, read, or save will appear here.') : 'Films, shows, anime, and manga you watch, read, or save will appear here.'}</p>
				<a href="/browse" class="btn action-chip">{pm ? p('alt:Browse Catalog') : 'Browse Catalog'}</a>
			{/if}
		</div>
	{:else}
		<ul class="grid">
			{#each entriesShown as entry (entry.id)}
				{@const sorted = sortBadge(entry, data.filters.sort)}
				<!-- A profile's own list (a phone, someone other than the owner): its cards open the title's
				     page, and the owner's edit and remove aren't offered. -->
				<li class="has-more" oncontextmenu={(e) => (data.ownList ? undefined : onEntryContext(e, entry))}>
					<a href={'link' in entry ? withBack(String(entry.link), `${page.url.pathname}${page.url.search}`) : `/entry/${entry.id}`} class="card">
						<div class="poster">
							{#if entry.posterUrl}
								<img src={entry.posterUrl} srcset={posterSrcset(entry.posterUrl)} sizes={POSTER_SIZES} alt="" loading="lazy" />
							{:else}
								<span class="poster-fallback" aria-hidden="true">{entry.categoryEmoji}</span>
							{/if}
							{#if !data.ownList}
								<MoreButton onopen={(e) => onEntryContext(e, entry)} top={entry.favorite ? 30 : 6} />
							{/if}
							{#if entry.favorite}
								<span class="fav" title="Favorite" aria-label="Favorite">★</span>
							{/if}
							{#if !data.ownList}
								<button type="button" class="hover-remove" title="Remove from library" onclick={(e) => { e.preventDefault(); e.stopPropagation(); if ('link' in entry) removeManga(entry.title); else removeEntry(entry.id); }}>&times;</button>
							{/if}
						</div>

						<div class="meta">
							<h3 class="card-title" title={entry.title} data-no-translate>{entry.title}</h3>
							<!-- Kept to the minimum: year, kind and how far you've got; then what it's sorted
							     by and its status. Everything else is on its page. -->
							<p class="sub faint tabular">
								{[entry.year ?? '—', entry.categoryName, reachedOf(entry)].filter(Boolean).join(' · ')}
							</p>
							<!-- What it's sorted by, then its status: both tags on one row. -->
							<div class="badges">
								{#if sorted}
									<span class="sorted tabular">{sorted}</span>
								{/if}
								<!-- Caught up, with the next episode announced: when it airs instead. -->
								{#if entry.nextAir}
									<span class="pill {entry.status}" title="S{entry.nextAir.season}E{entry.nextAir.episode}">New ep {whenText(entry.nextAir.date)}</span>
								{:else}
									{@const badgeText = statusLabel(entry.status, 'categorySlug' in entry && entry.categorySlug === 'manga')}
									<span class="pill {entry.status}">{pm ? p(badgeText) : badgeText}</span>
								{/if}
							</div>
						</div>
					</a>
				</li>
			{/each}
		</ul>
	{/if}
{/if}

<!-- svelte-ignore a11y_no_static_element_interactions -->
{#if ctxMenu}
	{@const isMangaEntry = ctxMenu.entry.id < 0}
	{@const entryKey = 'source' in ctxMenu.entry && ctxMenu.entry.source && ctxMenu.entry.sourceId ? `${ctxMenu.entry.source}:${ctxMenu.entry.sourceId}` : undefined}
	{@const entryHidden = isEntryHidden(ctxMenu.entry.title, entryKey)}
	{@const listKey = isMangaEntry ? mangaListKeyFrom('link' in ctxMenu.entry ? String(ctxMenu.entry.link) : '') : entryKey}
	<div class="ctx-backdrop" onclick={closeCtx} oncontextmenu={(e) => { e.preventDefault(); closeCtx(); }}></div>
	<div class="ctx-menu" use:fitOnScreen style="left: {ctxMenu.x}px; top: {ctxMenu.y}px;">
		{#if isMangaEntry}
			{@const mangaLink = 'link' in ctxMenu!.entry ? withBack(String(ctxMenu!.entry.link), `${page.url.pathname}${page.url.search}`) : `/manga/${encodeURIComponent(ctxMenu!.entry.title)}`}
			<button type="button" onclick={() => { goto(mangaLink + (mangaLink.includes('?') ? '&' : '?') + 'resume=1'); closeCtx(); }}>
				▶ Continue reading
			</button>
			<button type="button" onclick={() => { goto(mangaLink); closeCtx(); }}>
				View details
			</button>
			<hr />
			{#if canList(listKey)}<button type="button" onclick={() => addCtxToList(listKey)}>Add to a list…</button>{/if}
			<button type="button" onclick={() => { toggleHideFromFriends(ctxMenu!.entry.title, entryKey); closeCtx(); }}>
				{entryHidden ? 'Show to friends' : 'Hide from friends'}
			</button>
			<hr />
			<button type="button" class="ctx-danger" onclick={() => { removeManga(ctxMenu!.entry.title); closeCtx(); }}>
				Remove from library
			</button>
		{:else}
			<button type="button" onclick={() => { const e = ctxMenu!.entry; const t = watchTypeOf(e); goto(`/watch?title=${encodeURIComponent(e.title)}&type=${t}${e.year ? `&year=${e.year}` : ''}&auto=1`); closeCtx(); }}>
				{pm ? p('▶ Watch') : '▶ Watch'}
			</button>
			<button type="button" onclick={() => { goto(`/entry/${ctxMenu!.entry.id}?edit=1`); closeCtx(); }}>
				{pm ? p('Edit') : 'Edit'}
			</button>
			<hr />
			{#if ctxMenu.entry.status !== 'completed'}
				<button type="button" onclick={ctxMarkCompleted}>
					✓ {pm ? p('Mark completed') : 'Mark completed'}
				</button>
			{/if}
			<button type="button" onclick={ctxRewatch}>
				↻ {pm ? p('Rewatched +1') : 'Rewatched +1'}
			</button>
			{#if canList(listKey)}<button type="button" onclick={() => addCtxToList(listKey)}>Add to a list…</button>{/if}
			<button type="button" onclick={() => { toggleHideFromFriends(ctxMenu!.entry.title, entryKey); closeCtx(); }}>
				{entryHidden ? 'Show to friends' : 'Hide from friends'}
			</button>
			<hr />
			<button type="button" class="ctx-danger" onclick={ctxDelete}>
				{pm ? p('Remove from library') : 'Remove from library'}
			</button>
		{/if}
	</div>
{/if}

<!-- svelte-ignore a11y_no_static_element_interactions -->
{#if cwCtx}
	{@const cwHidden = isEntryHidden(cwCtx.item.title)}
	<div class="ctx-backdrop" onclick={closeCwCtx} oncontextmenu={(e) => { e.preventDefault(); closeCwCtx(); }}></div>
	<div class="ctx-menu" use:fitOnScreen style="left: {cwCtx.x}px; top: {cwCtx.y}px;">
		<button type="button" onclick={() => { goto(resumeHref(cwCtx!.item)); closeCwCtx(); }}>
			▶ {cwCtx.item.needsRelease ? 'Choose release' : pm ? p('Resume') : 'Resume'}
		</button>
		<button type="button" onclick={() => { toggleHideFromFriends(cwCtx!.item.title); closeCwCtx(); }}>
			{cwHidden ? 'Show to friends' : 'Hide from friends'}
		</button>
		<hr />
		{#if cwCtx.item.type === 'replay' || cwCtx.item.needsRelease}
			<!-- A sports replay: nothing to mark in the library. -->
		{:else if cwCtx.item.entryId && cwCtx.item.entryStatus === 'completed'}
			<button type="button" onclick={() => { markRewatched(cwCtx!.item.entryId!, cwCtx!.item.title, cwCtx!.item.type); closeCwCtx(); }}>
				↻ {pm ? p('Rewatched +1') : 'Rewatched +1'}
			</button>
		{:else}
			<button type="button" onclick={() => { markCompleted(cwCtx!.item.entryId, cwCtx!.item.title, cwCtx!.item.type, cwCtx!.item.posterUrl); closeCwCtx(); }}>
				✓ {pm ? p('Mark completed') : 'Mark completed'}
			</button>
		{/if}
		{#if cwCtx.item.entryId}
			<button type="button" onclick={() => { goto(`/entry/${cwCtx!.item.entryId}`); closeCwCtx(); }}>
				{pm ? p('View details') : 'View details'}
			</button>
		{:else if cwCtx.item.type !== 'replay'}
			<button type="button" onclick={() => { goto(`/browse?q=${encodeURIComponent(cwCtx!.item.title)}`); closeCwCtx(); }}>
				View details
			</button>
		{/if}
		<hr />
		<button type="button" class="ctx-danger" onclick={() => { removeContinue(cwCtx!.item.title, cwCtx!.item.type); closeCwCtx(); }}>
			{pm ? p('Remove') : 'Remove'}
		</button>
	</div>
{/if}

<style>
	.wrapped-here { margin-bottom: 22px; }

	.count {
		font-size: 0.85rem;
	}

	.count-breakdown {
		opacity: 0.7;
	}






.narrowed {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 12px;
		margin: -6px 0 14px;
		color: var(--ink-soft);
		font-size: 0.9rem;
	}

	.narrowed a {
		color: var(--accent);
	}

	.toolbar {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-bottom: 24px;
	}

	.toolbar :global(.chips) {
		order: 99;
		margin-bottom: 0;
	}

	.toolbar input {
		flex: 1 1 220px;
		min-width: 0;
	}

	.toolbar select {
		width: auto;
		min-width: 130px;
		max-width: 220px;
	}

	@media (max-width: 560px) {
		.toolbar input {
			flex-basis: 100%;
		}
		.toolbar select {
			flex: 1;
			min-width: 0;
		}
	}

	.grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(calc(155px * var(--poster-scale, 1)), 1fr));
		gap: 20px 16px;
	}

	/* Phones: three across (owner, 2026-11-15: two was too few), the words under each a little smaller. */
	@media (max-width: 560px) {
		.grid {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 14px 10px;
		}
		.grid .card-title {
			font-size: 0.86rem;
		}
		.grid .meta,
		.grid .sub {
			font-size: 0.72rem;
		}
	}

	.card {
		display: flex;
		flex-direction: column;
		gap: 9px;
	}

	.poster {
		position: relative;
		aspect-ratio: 2 / 3;
		max-width: 100%;
		background: var(--surface-2);
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		overflow: hidden;
		display: grid;
		place-items: center;
		transition:
			border-color 0.14s ease,
			transform 0.14s ease;
	}

	.card:hover .poster {
		border-color: var(--accent);
		transform: translateY(-2px);
	}

	.poster img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.poster-fallback {
		font-size: 2rem;
		opacity: 0.4;
	}

	.fav {
		position: absolute;
		top: 6px;
		right: 7px;
		color: var(--warn);
		font-size: 1rem;
		text-shadow: 0 1px 3px rgb(0 0 0 / 45%);
	}

	.hover-remove {
		position: absolute;
		top: 6px;
		left: 6px;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		border: none;
		background: rgba(0,0,0,0.65);
		color: #fff;
		font-size: 1.1rem;
		line-height: 1;
		display: grid;
		place-items: center;
		cursor: pointer;
		opacity: 0;
		transition: opacity 0.12s ease;
		z-index: 2;
	}

	li:hover .hover-remove { opacity: 1; }
	.hover-remove:hover { background: var(--danger, #c33); }

	.meta {
		display: flex;
		flex-direction: column;
		gap: 4px;
		/* The tags below size their text to the card's width (cqi). */
		container-type: inline-size;
	}

	/* At most two lines; a longer title ends in "…". */
	.card-title {
		font-family: var(--body);
		font-size: 0.92rem;
		font-weight: 600;
		line-height: 1.3;
		overflow-wrap: anywhere;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
	}

	.sub {
		font-size: 0.78rem;
		margin: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.badges {
		display: flex;
		align-items: center;
		flex-wrap: nowrap;
		gap: 4px;
		margin-top: 2px;
		min-width: 0;
	}

	.waiting {
		font-size: 0.72rem;
		font-weight: 600;
		padding: 2px 6px;
		border-radius: var(--radius-sm);
		background: var(--good-bg);
		color: var(--good);
		border: 1px solid var(--good);
	}

	.rating.mine {
		background: var(--accent-bg);
		color: var(--accent);
		border-color: var(--accent);
	}

	.rating,
	.rewatch,
	.sorted {
		font-size: 0.72rem;
		font-weight: 600;
		padding: 2px 6px;
		border-radius: var(--radius-sm);
		background: var(--sunk);
		color: var(--ink-soft);
		border: 1px solid var(--rule);
	}

	/* Both tags always share one row: their text shrinks with a narrower card (never bigger
	   than usual), so the longest pair, "Sep 28, 2026" and "Want to watch", always fits. */
	.badges .pill {
		flex: none;
		font-size: min(0.62rem, calc(6.2cqi - 1.9px));
		letter-spacing: 0.02em;
		padding: 2px 6px;
	}

	/* The value you sorted on leads, so the column reads down the page. */
	.sorted {
		background: var(--accent-bg);
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 35%, transparent);
		flex: none;
		font-size: min(0.66rem, calc(6.6cqi - 2px));
		padding: 1px 4px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 0;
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
		font-size: 1.3rem;
	}

	.empty .btn {
		margin-top: 8px;
	}

	.watching-item {
		position: relative;
	}

	/* A new episode came out of a show that was caught up. */
	.new-badge {
		position: absolute;
		top: 6px;
		left: 6px;
		z-index: 1;
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 2px 4px 2px 8px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: 0.72rem;
		font-weight: 700;
	}

	.new-badge button {
		border: none;
		background: none;
		color: inherit;
		font-size: 0.95rem;
		line-height: 1;
		padding: 0 3px;
		cursor: pointer;
		opacity: 0.75;
	}

	.new-badge button:hover {
		opacity: 1;
	}

	.watching-actions {
		position: absolute;
		top: 4px;
		right: 4px;
		display: flex;
		gap: 4px;
		z-index: 1;
		opacity: 0;
		transition: opacity 0.15s ease;
	}

	.watching-item:hover .watching-actions {
		opacity: 1;
	}

	.watching-dismiss,
	.watching-action {
		background: rgb(0 0 0 / 55%);
		border: none;
		color: #fff;
		font-size: 1rem;
		cursor: pointer;
		padding: 2px 7px;
		line-height: 1;
		border-radius: 50%;
	}

	.watching-dismiss:hover {
		background: var(--danger, #c33);
	}

	.watching-action:hover {
		background: var(--accent);
	}

	.ctx-backdrop {
		position: fixed;
		inset: 0;
		z-index: 900;
	}

	.ctx-menu {
		position: fixed;
		z-index: 901;
		min-width: 180px;
		background: var(--surface-2, #1e1e1e);
		border: 1px solid var(--rule, #333);
		border-radius: 8px;
		padding: 4px 0;
		box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
	}

	.ctx-menu button {
		display: block;
		width: 100%;
		padding: 8px 14px;
		border: none;
		background: none;
		color: var(--ink, #eee);
		font-size: 0.85rem;
		text-align: left;
		cursor: pointer;
	}

	.ctx-menu button:hover {
		background: var(--accent);
		color: var(--accent-ink, #fff);
	}

	.ctx-menu hr {
		border: none;
		border-top: 1px solid var(--rule, #333);
		margin: 4px 0;
	}

	.ctx-danger {
		color: var(--danger, #c33) !important;
	}

	.ctx-danger:hover {
		background: var(--danger, #c33) !important;
		color: #fff !important;
	}
</style>
