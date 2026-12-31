<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { posterSrcset, POSTER_SIZES } from '$lib/poster';
	import PosterPlaceholder from '$lib/PosterPlaceholder.svelte';
	import { watchTypeOf } from '$lib/watchType';
	import MoreButton from '$lib/MoreButton.svelte';
	import CardRemove from '$lib/CardRemove.svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { withBack } from '$lib/back';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { KeptFromFriends } from '$lib/keptFromFriends.svelte';
	import { STATUSES, statusLabel, sortBadge, isWatched, KEPT_FILTERS } from '$lib/constants';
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
	import { SearchBox } from '$lib/searchBox.svelte';
	import CategoryTabs from '$lib/CategoryTabs.svelte';
	import LibraryHeader from '$lib/LibraryHeader.svelte';
	import WrappedCard from '$lib/WrappedCard.svelte';
	import FillingIn from '$lib/FillingIn.svelte';
	import TagFilter from '$lib/TagFilter.svelte';
	import FriendsView from '$lib/FriendsView.svelte';
	import OnlineFriends from '$lib/OnlineFriends.svelte';
	import FriendsNotices from '$lib/FriendsNotices.svelte';
	import FriendsFeed from '$lib/FriendsFeed.svelte';
	import { p } from '$lib/altText';
	import { removeManga, removeTitle, saveAndShow } from '$lib/save.svelte';
	import { canList, pickLists } from '$lib/listBox.svelte';
	import { mangaListKeyFrom } from '$lib/lists';
	import { playHref } from '$lib/tv/tiles';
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

	function setParam(key: string, value: string, replaceState = false) {
		const params = new URLSearchParams(window.location.search);
		if (value || kept(key)) params.set(key, value);
		else params.delete(key);
		goto(`?${params.toString()}`, { keepFocus: true, noScroll: true, replaceState });
	}

	/** Tag filters are multi-value, so they replace all `tag` params at once. */
	function setTags(ids: number[]) {
		const params = new URLSearchParams(window.location.search);
		params.delete('tag');
		for (const id of ids) params.append('tag', String(id));
		if (ids.length === 0) params.set('tag', '');
		goto(`?${params.toString()}`, { keepFocus: true, noScroll: true });
	}

	/** Tags and years cleared in one navigation (two gotos each read the old address and undid the other). */
	function clearTagFilters() {
		const params = new URLSearchParams(window.location.search);
		params.set('tag', '');
		params.set('yearFrom', '');
		params.set('yearTo', '');
		goto(`?${params.toString()}`, { keepFocus: true, noScroll: true });
	}

	const search = new SearchBox(() => data.filters.q, (words, carriesOn) => setParam('q', words, carriesOn));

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

	/** The filters narrowing the library, in words ("Want to watch", "Comedy", "2010–2019"). */
	const narrowedBy = $derived(
		[
			data.filters.status ? statusLabel(data.filters.status) : '',
			...data.tags.filter((tag) => data.filters.tags.includes(tag.id)).map((tag) => tag.name),
			data.filters.yearFrom || data.filters.yearTo ? `${data.filters.yearFrom ?? '…'}–${data.filters.yearTo ?? '…'}` : ''
		].filter(Boolean)
	);

	const friends = new KeptFromFriends(() => data.hiddenTokens ?? []);

	/* ------------------------------------------------------------ right-click menus */

	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	const openMenu = (e: MouseEvent, items: MenuItem[]) => (menu = { at: menuAt(e, items.length), items });

	/** A card's page: the library's own for its owner, the title's for someone else's list. */
	function cardHref(entry: typeof data.entries[0]): string {
		const here = `${page.url.pathname}${page.url.search}`;
		if ('link' in entry) return withBack(String(entry.link), here);
		return data.ownList ? withBack(`/title/${entry.source}/${encodeURIComponent(entry.sourceId ?? '')}`, here) : `/entry/${entry.id}`;
	}
	type Card = typeof data.entries[0];
	function entryMenu(e: MouseEvent, entry: Card) {
		const manga = entry.id < 0;
		const key = 'source' in entry && entry.source && entry.sourceId ? `${entry.source}:${entry.sourceId}` : undefined;
		const listKey = manga ? mangaListKeyFrom('link' in entry ? String(entry.link) : '') : key;
		const href = cardHref(entry);
		const mark = (action: 'complete' | 'rewatch') => void saveAndShow('/api/entries', { id: entry.id, action }, 'PATCH');
		const tmdb = entry.source === 'tmdb' ? (entry.sourceId ?? undefined) : undefined;
		// (The box to pick a list in opens where the menu was.)
		const at = { x: e.clientX, y: e.clientY };
		const pick = () => pickLists({ key: listKey!, title: entry.title, year: entry.year, type: manga ? 'manga' : watchTypeOf(entry), poster: entry.posterUrl }, at);

		openMenu(e, [
			...(manga
				? [
						{ label: 'Continue reading', run: () => void goto(`${href}${href.includes('?') ? '&' : '?'}resume=1`) },
						{ label: 'View details', run: () => void goto(href) },
						'-' as const
					]
				: [
						{ label: 'Watch', run: () => void goto(playHref(entry.title, watchTypeOf(entry), entry.year, undefined, undefined, false, tmdb)) },
						data.ownList ? { label: 'View details', run: () => void goto(href) } : { label: 'Edit', run: () => void goto(`/entry/${entry.id}?edit=1`) },
						'-' as const,
						...(entry.status !== 'completed' ? [{ label: 'Mark completed', run: () => mark('complete') }] : []),
						...(!data.ownList && isWatched(entry.status) ? [{ label: 'Rewatched +1', run: () => mark('rewatch') }] : [])
					]),
			...(canList(listKey) ? [{ label: 'Add to a list…', run: pick }] : []),
			friends.line(entry.title, key),
			'-',
			{ label: 'Remove from library', danger: true, run: () => void remove(entry) }
		]);
	}

	async function remove(entry: { id: number; title: string; series?: string }) {
		if (await ('link' in entry ? removeManga(entry.title, entry.series) : removeTitle(entry.id, entry.title))) await invalidateAll();
	}
</script>

<svelte:window onkeydown={search.slash} />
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
	friendCount={data.friendCount}
	active={data.filters.cat}
	altMode={pm}
/>

{#if data.filters.cat === 'friends'}
	<OnlineFriends initial={data.friendsStart} />
	{#if data.friendsStart?.online}
		<FriendsNotices />
		<FriendsFeed start={data.friendsStart.activity} startSize={data.friendsStart.feedSize} startPeople={data.friendsStart.feedPeople} />
	{/if}
	<FriendsView mine={data.myTitles} altMode={pm} files={data.friendsStart?.files ?? null} />
{:else}
	<FillingIn />

	<div class="filter-bar" class:two={!data.hasTags}>
		<input
			type="search"
			id="search"
			placeholder={data.ownList ? 'Search your library' : data.notesAllowed === false ? (pm ? p('Search titles') : 'Search titles') : pm ? p('alt:Search titles and notes…') : "Search titles and notes…"}
			bind:this={search.box}
			bind:value={search.text}
			oninput={search.typed}
			onkeydown={search.key}
			aria-label={pm ? p('alt:Search your library') : "Search your library"}
		/>

		{#if data.hasTags}
			<TagFilter
				tags={data.tags}
				selected={data.filters.tags}
				onchange={setTags}
				onclear={clearTagFilters}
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
				<p class="muted">{pm ? p('alt:Movies, shows, anime, and manga you watch, read, or save will appear here.') : 'Movies, shows, anime, and manga you watch, read, or save will appear here.'}</p>
				<a href="/browse" class="btn action-chip">{pm ? p('alt:Browse Catalog') : 'Browse Catalog'}</a>
			{/if}
		</div>
	{:else}
		<ul class="grid">
			{#each entriesShown as entry (entry.id)}
				{@const sorted = sortBadge(entry, data.filters.sort)}
				<li class="has-more" oncontextmenu={(e) => entryMenu(e, entry)}>
					<a href={cardHref(entry)} class="card">
						<div class="poster">
							{#if entry.posterUrl}
								<img src={entry.posterUrl} srcset={posterSrcset(entry.posterUrl)} sizes={POSTER_SIZES} alt="" loading="lazy" />
							{:else}
								<PosterPlaceholder title={entry.title} />
							{/if}
							<MoreButton onopen={(e) => entryMenu(e, entry)} top={entry.favorite ? 30 : 6} />
							{#if entry.favorite}
								<span class="fav" title="Favorite" aria-label="Favorite"><Icon name="star" size="1em" filled /></span>
							{/if}
							<CardRemove onremove={() => remove(entry)} />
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
									<span class="sorted tabular">{#if data.filters.sort === 'rating'}<Icon name="star" size="1em" filled inline />&nbsp;{/if}{sorted}</span>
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

{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}

<style>
	.wrapped-here { margin-bottom: 22px; }

	.narrowed {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 12px;
		margin: -6px 0 14px;
		color: var(--ink-soft);
		font-size: var(--text-md);
	}

	.narrowed a {
		color: var(--accent);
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
			font-size: var(--text-sm);
		}
		.grid .meta,
		.grid .sub {
			font-size: var(--text-2xs);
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

	.fav {
		position: absolute;
		top: 6px;
		right: 7px;
		color: var(--warn);
		font-size: var(--text-md);
		text-shadow: 0 1px 3px rgb(0 0 0 / 45%);
	}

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
		font-size: var(--text-md);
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
		font-size: var(--text-xs);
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
		border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent);
		border-radius: var(--radius-sm);
		background: var(--accent-bg);
		color: var(--accent);
		font-weight: 600;
		flex: none;
		font-size: min(0.66rem, calc(6.6cqi - 2px));
		padding: 1px 4px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 0;
	}

	/* A phone's cards: no capitals and hardly any room around the words, so the words themselves can be
	   bigger and still share the row. */
	@container (max-width: 150px) {
		.badges {
			gap: 3px;
		}

		.badges .pill,
		.sorted {
			font-size: calc((100cqi - 19px) / 13.8);
			padding: 1px 3px;
			letter-spacing: 0;
		}

		.badges .pill {
			display: block;
			flex: 0 1 auto;
			min-width: 0;
			text-transform: none;
			overflow: hidden;
			text-overflow: ellipsis;
		}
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

	.empty .btn {
		margin-top: 8px;
	}

</style>
