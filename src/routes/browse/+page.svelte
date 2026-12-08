<script module lang="ts">
	import type { SearchResult } from '$lib/server/metadata/types';

	let returnToShelf: {
		href: string;
		scroll: number;
		extra: Record<string, SearchResult[]>;
		at: Record<string, number>;
		shelfMode: Record<string, string>;
		ended: Record<string, boolean>;
	} | undefined;
</script>

<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { initialsOf, letterColor } from '$lib/avatarColor';
	import { fitOnScreen } from '$lib/fitOnScreen';
	import { onReachBottom } from '$lib/infiniteScroll';
	import PosterPlaceholder from '$lib/PosterPlaceholder.svelte';
	import { posterSrcset, POSTER_SIZES } from '$lib/poster';
	import { watchTypeOf } from '$lib/watchType';
	import MoreButton from '$lib/MoreButton.svelte';
	import MoreLikeThis from '$lib/MoreLikeThis.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import { afterNavigate, beforeNavigate, goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import BackBar from '$lib/BackBar.svelte';
	import RandomPick from '$lib/RandomPick.svelte';
	import { p, pRandom } from '$lib/altText';
	import { titleKey } from '$lib/titleKey';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const pm = $derived(page.data.altMode);

	const TABS = [
		{ value: '', label: 'Everything' },
		{ value: 'movies', label: 'Films' },
		{ value: 'tv', label: 'TV Series' },
		{ value: 'anime', label: 'Anime' },
		{ value: 'actors', label: 'Actors' }
	];

	const MODES = [
		{ value: 'trending', label: 'Trending now' },
		{ value: 'popular', label: 'All time' }
	];

	const SORTS = [
		{ value: '', label: 'Most voted' },
		{ value: 'vote_average', label: 'Highest rated' },
		{ value: 'popularity', label: 'Most popular' },
		{ value: 'release_date_desc', label: 'Newest first' },
		{ value: 'release_date_asc', label: 'Oldest first' }
	];

	const GENRES = [
		{ value: '', label: 'Any genre' },
		{ value: '28', label: 'Action' },
		{ value: '12', label: 'Adventure' },
		{ value: '16', label: 'Animation' },
		{ value: '35', label: 'Comedy' },
		{ value: '80', label: 'Crime' },
		{ value: '99', label: 'Documentary' },
		{ value: '18', label: 'Drama' },
		{ value: '10751', label: 'Family' },
		{ value: '14', label: 'Fantasy' },
		{ value: '36', label: 'History' },
		{ value: '27', label: 'Horror' },
		{ value: '9648', label: 'Mystery' },
		{ value: '10749', label: 'Romance' },
		{ value: '878', label: 'Sci-Fi' },
		{ value: '53', label: 'Thriller' },
		{ value: '10752', label: 'War' },
		{ value: '37', label: 'Western' }
	];

	/** Filters live in the URL, so a search you liked is a link you can keep. */
	function setParam(key: string, value: string) {
		const params = new URLSearchParams(window.location.search);
		if (value) params.set(key, value);
		else params.delete(key);
		goto(`?${params.toString()}`, { keepFocus: true, noScroll: true });
	}

	function setParams(pairs: Record<string, string>) {
		const params = new URLSearchParams(window.location.search);
		for (const [k, v] of Object.entries(pairs)) {
			if (v) params.set(k, v);
			else params.delete(k);
		}
		goto(`?${params.toString()}`, { keepFocus: true, noScroll: true });
	}

	let yearFromInput = $state<number | undefined>(untrack(() => data.yearFrom ?? undefined));
	let yearToInput = $state<number | undefined>(untrack(() => data.yearTo ?? undefined));
	let browseFilterOpen = $state(false);
	let browseFilterPanel = $state<HTMLDivElement | null>(null);

	$effect(() => { yearFromInput = data.yearFrom ?? undefined; });
	$effect(() => { yearToInput = data.yearTo ?? undefined; });

	function applyYears() {
		setParams({ from: String(yearFromInput ?? ''), to: String(yearToInput ?? '') });
	}

	const browseFilterCount = $derived((data.genre ? 1 : 0) + (data.yearFrom || data.yearTo ? 1 : 0));

	function onBrowseFilterClick(e: MouseEvent) {
		if (browseFilterPanel && !browseFilterPanel.contains(e.target as Node)) browseFilterOpen = false;
	}

	let searchText = $state(untrack(() => data.q));
	let searchEl = $state<HTMLInputElement | null>(null);
	// Not while the box is being typed in: a slower, older search coming back (or the space the
	// server trims off the end) would take away letters typed since. Same as the library's box.
	$effect(() => {
		const q = data.q;
		if (searchEl && document.activeElement !== searchEl) searchText = q;
	});

	let typing: ReturnType<typeof setTimeout>;
	function onSearch() {
		clearTimeout(typing);
		typing = setTimeout(() => setParam('q', searchText), 150);
	}

	function onBrowseKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			browseFilterOpen = false;
			return;
		}
		if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
			const tag = (document.activeElement as HTMLElement | null)?.tagName;
			if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
			e.preventDefault();
			searchEl?.focus();
			searchEl?.select();
		}
	}

	/* ------------------------------------------------- what you already have */

	const owned = $derived(data.owned as Record<string, number>);
	const posters = $derived((data.posters ?? {}) as Record<number, string>);
	const keyOf = (result: SearchResult) => `${result.source}:${result.sourceId}`;
	/** In the library from the other site (an AniList result for a TMDB entry): same title and year. */
	const ownedByTitle = (result: SearchResult) => (result.year ? owned[titleKey(result.title, result.year)] : undefined);

	/** Added during this visit — the page doesn't reload, so it tracks its own. */
	let justAdded = $state<Record<string, number>>({});
	let justRemoved = $state<Set<number>>(new Set());
	let problem = $state('');

	const have = (result: SearchResult) => entryIdOf(result) !== null;

	/** In the library: its poster there, so the two match. */
	function posterOf(result: SearchResult): string | null {
		const id = entryIdOf(result);
		return (id && posters[id]) || result.posterUrl || null;
	}

	function entryIdOf(result: SearchResult): number | null {
		const k = keyOf(result);
		const id = justAdded[k] ?? owned[k] ?? ownedByTitle(result);
		return id === undefined || justRemoved.has(id) ? null : id;
	}

	async function remove(result: SearchResult) {
		const id = entryIdOf(result);
		if (!id) return;
		problem = '';
		try {
			const response = await fetch('/api/entries', {
				method: 'DELETE',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ id })
			});
			if (!response.ok) throw new Error(String(response.status));
			justRemoved = new Set([...justRemoved, id]);
		} catch {
			problem = 'That could not be removed. Try again in a moment.';
		}
	}

	let ctxMenu = $state<{ x: number; y: number; result: SearchResult } | null>(null);

	function onCardContext(e: MouseEvent, result: SearchResult) {
		e.preventDefault();
		const menuW = 200;
		const menuH = 220;
		const x = Math.min(e.clientX, window.innerWidth - menuW);
		const y = Math.min(e.clientY, window.innerHeight - menuH);
		ctxMenu = { x, y, result };
	}

	function closeCtx() { ctxMenu = null; }

	async function add(result: SearchResult, status: string) {
		problem = '';

		try {
			const response = await fetch('/api/add', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ source: result.source, sourceId: result.sourceId, status })
			});

			if (!response.ok) {
				problem = 'That could not be added. Try again in a moment.';
				return;
			}

			const added = await response.json();
			justAdded = { ...justAdded, [keyOf(result)]: added.id };
		} catch {
			problem = 'That could not be added — no connection.';
		}
	}

	/* ------------------------------------------------------- show me more */

	/**
	 * Pages loaded on top of the first, per shelf.
	 *
	 * The server sends page one so the page renders with something on it; every
	 * "Show more" after that appends rather than reloading, because the whole
	 * point is to keep going without losing what you were already looking at.
	 */
	let extra = $state<Record<string, SearchResult[]>>({});
	let at = $state<Record<string, number>>({});
	/** The list a shelf has moved on to (anime: from trending to all-time once trending runs out). */
	let shelfMode = $state<Record<string, string>>({});
	let loading = $state<Record<string, boolean>>({});
	const pendingPages = new Map<string, AbortController>();
	let ended = $state<Record<string, boolean>>({});
	/** A shelf whose last "Show more" didn't come back: its button says so, and can be pressed again. */
	let failed = $state<Record<string, boolean>>({});

	// A change of category or trending/all-time replaces the shelves entirely,
	// so anything loaded on top of the old ones has to go with them.
	const shelfView = $derived(`${data.q}:${data.cat}:${data.mode}:${data.sort}:${data.yearFrom}:${data.yearTo}:${data.genre}:${data.adult}:${data.groupFilms}`);

	/** Browse's 18+ switch (off unless turned on): ecchi and erotic anime in the shelves too. Search always finds them. */
	let savingAdult = $state(false);
	async function setAdult(on: boolean) {
		savingAdult = true;
		await fetch('/api/browse-adult', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) }).catch(() => null);
		await invalidateAll();
		savingAdult = false;
	}

	/** An anime's films in its Specials tab (on unless turned off), or beside it in the anime shelves. */
	async function setGroupFilms(on: boolean) {
		savingAdult = true;
		await fetch('/api/browse-films', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) }).catch(() => null);
		await invalidateAll();
		savingAdult = false;
	}

	$effect(() => {
		void shelfView;
		extra = {};
		at = {};
		shelfMode = {};
		loading = {};
		ended = {};
		failed = {};
		return () => {
			for (const request of pendingPages.values()) request.abort();
			pendingPages.clear();
		};
	});

	/*
	 * Each title once: the first page coming again (a refresh, a profile change) can carry one that
	 * "Show more" already added, and the same key twice stopped Browse with a page error (two
	 * friends' reports, 2026-12-06).
	 */
	const onceEach = (list: SearchResult[]) => {
		const seen = new Set<string>();
		return list.filter((one) => !seen.has(one.key) && Boolean(seen.add(one.key)));
	};
	const shelfResults = (shelf: { key: string; results: SearchResult[] }) => onceEach([
		...shelf.results,
		...(extra[shelf.key] ?? [])
	]);

	/**
	 * Three pages at a time, asked for together (one after another, a slow site made each click
	 * wait for all three in turn). Twenty seconds at most: what doesn't come back by then leaves
	 * the button to try again, rather than saying that's everything.
	 */
	async function more(shelf: { key: string; results: SearchResult[]; page: number }) {
		if (pendingPages.has(shelf.key)) return;
		const request = new AbortController();
		const view = shelfView;
		pendingPages.set(shelf.key, request);
		loading[shelf.key] = true;
		failed = { ...failed, [shelf.key]: false };
		const PAGES_PER_CLICK = 4;

		const pageOf = async (n: number, mode: string): Promise<SearchResult[]> => {
			let moreUrl = `/api/browse?cat=${encodeURIComponent(shelf.key)}&mode=${mode}&page=${n}`;
			if (data.sort) moreUrl += `&sort=${data.sort}`;
			if (data.yearFrom) moreUrl += `&from=${data.yearFrom}`;
			if (data.yearTo) moreUrl += `&to=${data.yearTo}`;
			if (data.genre) moreUrl += `&genre=${data.genre}`;
			const response = await fetch(moreUrl, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]) });
			if (!response.ok) throw new Error(String(response.status));
			return (await response.json()).results ?? [];
		};

		try {
			const already = new Set(shelfResults(shelf).map((one) => one.key));
			let currentPage = at[shelf.key] ?? shelf.page;
			let mode = shelfMode[shelf.key] ?? data.mode;
			let fresh: SearchResult[] = [];

			// Anime runs out of what's trending quickly; then it carries on with the all-time list,
			// from its first page (it went on at trending's page number, so the best-known were skipped).
			for (let round = 0; round < 2 && fresh.length === 0; round++) {
				const numbers = Array.from({ length: PAGES_PER_CLICK }, (_, i) => currentPage + 1 + i);
				const pages = await Promise.all(numbers.map((n) => pageOf(n, mode)));
				if (request.signal.aborted || view !== shelfView) return;
				currentPage = numbers.at(-1)!;
				fresh = pages.flat().filter((one) => {
					if (already.has(one.key)) return false;
					already.add(one.key);
					return true;
				});
				if (fresh.length === 0 && shelf.key === 'anime' && mode === 'trending' && !data.sort) {
					mode = 'popular';
					currentPage = 0;
				} else break;
			}

			if (fresh.length > 0) {
				extra = { ...extra, [shelf.key]: [...(extra[shelf.key] ?? []), ...fresh] };
				at = { ...at, [shelf.key]: currentPage };
				shelfMode = { ...shelfMode, [shelf.key]: mode };
			} else {
				ended = { ...ended, [shelf.key]: true };
			}
		} catch {
			if (!request.signal.aborted && view === shelfView) failed = { ...failed, [shelf.key]: true };
		} finally {
			if (pendingPages.get(shelf.key) === request) {
				pendingPages.delete(shelf.key);
				loading[shelf.key] = false;
			}
		}
	}

	/** Where "back" should return to, including whatever you searched for. */
	const here = $derived(`/browse${page.url.search}`);

	let showBackToTop = $state(false);

	function onScroll() {
		showBackToTop = window.scrollY > 600;
	}

	function scrollToTop() {
		window.scrollTo({ top: 0, behavior: 'smooth' });
	}

	$effect(() => {
		window.addEventListener('scroll', onScroll, { passive: true });
		return () => window.removeEventListener('scroll', onScroll);
	});

	const link = (result: SearchResult) =>
		`/title/${result.source}/${encodeURIComponent(result.sourceId)}?back=${encodeURIComponent(here)}`;
	const entryLink = (id: number) => `/entry/${id}?back=${encodeURIComponent(here)}`;

	beforeNavigate(({ to, type }) => {
		if (type === 'popstate' || to?.route.id !== '/browse') clearTimeout(typing);
		if (to?.url.searchParams.get('back') === here &&
			(to.route.id === '/title/[source]/[id]' || to.route.id === '/entry/[id]')) {
			returnToShelf = { href: here, scroll: window.scrollY, extra, at, shelfMode, ended };
		} else if (to?.route.id !== '/browse') {
			returnToShelf = undefined;
		}
	});

	afterNavigate(async ({ from, to, type }) => {
		if (type === 'popstate') searchText = data.q;
		const saved = returnToShelf;
		returnToShelf = undefined;
		if (!saved || !to || saved.href !== to.url.pathname + to.url.search ||
			(from?.route.id !== '/title/[source]/[id]' && from?.route.id !== '/entry/[id]')) return;

		extra = saved.extra;
		at = saved.at;
		shelfMode = saved.shelfMode;
		ended = saved.ended;
		const content = data.content;
		await content.catch(() => {});
		await tick();
		if (data.content === content && here === saved.href) window.scrollTo(0, saved.scroll);
	});
</script>

<svelte:window onmousedown={onBrowseFilterClick} onkeydown={onBrowseKeydown} />
<svelte:head><title>{pm ? p('alt:Browse') : 'Browse'} · {pm ? p('alt:Catalog') : 'Catalog'}</title></svelte:head>

<BackBar />

<header class="masthead">
	<span class="masthead-eyebrow">Discover</span>
	<h1 class="masthead-title">
		{pm
			? p('alt:Browse everything')
			: data.cat === 'movies'
				? 'Movies'
				: data.cat === 'tv'
					? 'TV Shows'
					: data.cat === 'anime'
						? 'Anime'
						: data.cat === 'actors'
							? 'People'
							: 'Explore Catalog'}
	</h1>
</header>

<div class="toolbar">
	<div class="search-wrap">
		<input
			type="search"
			placeholder={data.cat === 'actors' ? (pm ? p('alt:Search actors…') : "Search actors, directors, composers…") : (pm ? p('alt:Search for anything…') : "Search for anything… (press /)")}
			bind:this={searchEl}
			bind:value={searchText}
			oninput={onSearch}
			aria-label={data.cat === 'actors' ? "Search actors" : "Search every title"}
		/>
		{#if !searchText}
			<kbd class="search-kbd" aria-hidden="true">/</kbd>
		{/if}
	</div>
</div>

<nav class="tabs">
	<div class="cat-tabs">
		{#each TABS as tab (tab.value)}
			<button
				type="button"
				class="cat-tab"
				class:active={data.cat === tab.value}
				aria-pressed={data.cat === tab.value}
				onclick={() => setParam('cat', tab.value)}
			>
				{pm ? p(tab.label) : tab.label}
			</button>
		{/each}
	</div>

	{#if !data.q && data.cat !== 'actors'}
		<span class="modes">
			{#each MODES as option (option.value)}
				<button
					type="button"
					class="mode-btn"
					class:active={data.mode === option.value}
					aria-pressed={data.mode === option.value}
					onclick={() => setParam('mode', option.value === 'trending' ? '' : option.value)}
				>
					{pm ? p(option.label) : option.label}
				</button>
			{/each}
		</span>
	{/if}
</nav>

{#if !data.q && data.cat !== 'actors'}
	<div class="browse-toolbar">
		<SelectMenu
			ariaLabel="Sort by"
			options={SORTS}
			value={data.sort || ''}
			onchange={(next) => setParam('sort', next)}
		/>

		<div class="browse-filter-wrap" bind:this={browseFilterPanel}>
			<button
				type="button"
				class="btn action-chip browse-filter-trigger"
				class:on={browseFilterCount > 0}
				aria-expanded={browseFilterOpen}
				onclick={(e) => { e.stopPropagation(); browseFilterOpen = !browseFilterOpen; }}
			>
				{browseFilterCount > 0 ? `${browseFilterCount} filter${browseFilterCount === 1 ? '' : 's'}` : 'Filter'}
				<span class="caret" aria-hidden="true">▾</span>
			</button>

			{#if browseFilterOpen}
				<div class="browse-filter-panel">
					<span class="browse-filter-label">Genre</span>
					<SelectMenu
						ariaLabel="Genre"
						fullWidth={true}
						options={GENRES}
						value={String(data.genre ?? '')}
						onchange={(next) => setParam('genre', next)}
					/>

					<label class="browse-filter-label">Year range</label>
					<div class="browse-year-row">
						<input type="number" min="1900" max="2030" placeholder="From" aria-label="From year" bind:value={yearFromInput} onchange={applyYears} />
						<span class="browse-year-dash">–</span>
						<input type="number" min="1900" max="2030" placeholder="To" aria-label="To year" bind:value={yearToInput} onchange={applyYears} />
					</div>

					<label class="browse-adult">
						<input type="checkbox" checked={data.adult} disabled={savingAdult} onchange={(e) => setAdult(e.currentTarget.checked)} />
						Show 18+
					</label>
					<label class="browse-adult" title="Hide franchise anime movies from browse lists and keep them under their series' Specials tab">
						<input type="checkbox" checked={data.groupFilms} disabled={savingAdult} onchange={(e) => setGroupFilms(e.currentTarget.checked)} />
						Hide franchise anime movies
					</label>

					{#if browseFilterCount > 0}
						<button type="button" class="browse-filter-clear" onclick={() => setParams({ genre: '', from: '', to: '' })}>
							Clear all
						</button>
					{/if}
				</div>
			{/if}
		</div>

		{#if data.tmdbEnabled}
			<RandomPick cat={data.cat} genre={data.genre} genreName={GENRES.find((g) => g.value === String(data.genre ?? ''))?.label ?? ''} />
		{/if}
	</div>
{/if}

{#if !data.tmdbEnabled}
	<p class="msg" role="status">
		Without a TMDB key this only finds anime. <a href="/settings/services">Add one</a> and films
		and series appear here too.
	</p>
{/if}

{#if problem}
	<p class="msg bad" role="alert">{problem}</p>
{/if}

{#snippet browsePeople(content: Extract<Awaited<PageData['content']>, { kind: 'people' }>)}
	{#if data.q && data.q.length >= 2}
		{#if content.people.length === 0}
			<p class="muted actor-none">No one found for "{data.q}".</p>
		{:else}
			<p class="results-meta faint small tabular">
				{content.people.length} {content.people.length === 1 ? 'person' : 'people'} for "{data.q}"
			</p>
		{/if}
	{/if}

	<ul class="actor-list">
		{#each content.people as person (person.key)}
			<li>
				<a href="{person.href}{person.href.includes('?') ? '&' : '?'}back={encodeURIComponent(here)}">
					{#if person.photo}
						<img src={person.photo} alt="" loading="lazy" />
					{:else}
						<span class="noface" style:background="linear-gradient(135deg, color-mix(in srgb, {letterColor(person.name)} 72%, #181a24), color-mix(in srgb, {letterColor(person.name)} 42%, #0c0d12))" style:color="#fff" style:font-weight="700" aria-hidden="true">{initialsOf(person.name)}</span>
					{/if}
					<span class="actor-who">
						<span class="actor-name">
							{person.name}
							{#if person.inLibrary}
								<span class="lib-chip">In library</span>
							{/if}
						</span>
						{#if person.subtitle}
							<span class="faint small tabular">{person.subtitle}</span>
						{/if}
					</span>
				</a>
			</li>
		{/each}
	</ul>

	{#if !data.q && content.trending.length > 0}
		<section class="trending">
			<h2 class="trending-label">{pm ? p('alt:Trending this week') : 'Trending this week'}</h2>
			<ul class="trend-grid">
				{#each content.trending as person (person.id)}
					<li>
						<a href="/person/tmdb:{person.id}?back={encodeURIComponent(here)}">
							<div class="trend-photo">
								<img src={person.photo} alt="" loading="lazy" />
							</div>
							<span class="trend-name">{person.name}</span>
							{#if person.knownFor}
								<span class="trend-known faint">{person.knownFor}</span>
							{/if}
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
{/snippet}

{#snippet card(result: SearchResult)}
	<li class="card has-more" class:mine={have(result)} oncontextmenu={(e) => onCardContext(e, result)}>
		<a href={link(result)} class="card-link" aria-label={result.title}></a>
		<div class="poster">
			{#if posterOf(result)}
				<img src={posterOf(result)} srcset={posterSrcset(posterOf(result))} sizes={POSTER_SIZES} alt="" loading="lazy" />
			{:else}
				<PosterPlaceholder title={result.title} year={result.year} kind={result.kind} />
			{/if}
			{#if have(result)}<span class="tick" title="In your library">&check;</span>{/if}
			<MoreButton onopen={(e) => onCardContext(e, result)} top={have(result) ? 36 : 6} />
			{#if have(result)}
				<button type="button" class="hover-remove" title="Remove from library" onclick={(e) => { e.preventDefault(); e.stopPropagation(); remove(result); }}>&times;</button>
			{:else}
				<span class="hover-actions">
					<button type="button" title="Add as completed" onclick={(e) => { e.stopPropagation(); add(result, 'completed'); }}>+ Add</button>
					<button type="button" title="Add to watchlist" onclick={(e) => { e.stopPropagation(); add(result, 'planned'); }}>♡ Watchlist</button>
				</span>
			{/if}
		</div>

		<span class="name">{result.title}</span>

		<p class="sub faint tabular">
			{result.year ?? '—'} · {result.kind}{#if result.externalRating}&nbsp;· {result.externalRating.toFixed(
					1
				)}{/if}
		</p>

		{#if result.overview}
			<p class="blurb">{result.overview}</p>
		{/if}

		{#if have(result) && justAdded[keyOf(result)]}
			<a class="added" href={entryLink(justAdded[keyOf(result)])}>{pm ? p('alt:Added →') : 'Added →'}</a>
		{:else if have(result)}
			<span class="added">{pm ? p('In your library') : 'In your library'}</span>
		{/if}
	</li>
{/snippet}

{#snippet browseTitles(content: Extract<Awaited<PageData['content']>, { kind: 'titles' }>)}
	{@const activeShelf = content.shelves[0]}
	{#if data.q}
		{#if content.results.length === 0}
			<p class="empty muted">Nothing found for "{data.q}".</p>
		{:else}
			<p class="results-meta faint small tabular">
				{content.results.length} {content.results.length === 1 ? 'result' : 'results'} for "{data.q}"
			</p>
			<ul class="grid">
				{#each onceEach(content.results) as result (result.key)}
					{@render card(result)}
				{/each}
			</ul>
			{#if content.results.length <= 6 && (content.results[0]?.source === 'tmdb' || content.results[0]?.source === 'anilist')}
				{@const top = content.results[0]}
				<MoreLikeThis source={top.source} sourceId={top.sourceId} title={top.title} heading={`More like ${top.title}`} />
			{/if}
		{/if}
	{:else if !activeShelf}
		<p class="empty muted">Nothing to show. Check your connection, or search for a title.</p>
	{:else}
		<section class="shelf">
			<h2>{pm ? p(activeShelf.label) : activeShelf.label}</h2>
			<ul class="grid">
				{#each shelfResults(activeShelf) as result (result.key)}
					{@render card(result)}
				{/each}
			</ul>

			{#if ended[activeShelf.key]}
				<p class="faint end">{activeShelf.key.startsWith('addon~') ? "That's the whole list." : "That's everything TMDB has here."}</p>
			{:else if failed[activeShelf.key]}
				<button type="button" class="btn more" onclick={() => more(activeShelf)}>
					Couldn't load more. Try again
				</button>
			{:else}
				<div class="scroll-sentinel" use:onReachBottom={() => !loading[activeShelf.key] && more(activeShelf)}>
					<span class="faint small">{loading[activeShelf.key] ? (pm ? pRandom() : 'Finding more…') : ''}</span>
				</div>
			{/if}
		</section>
	{/if}
{/snippet}

{#await data.content}
	<p class="empty muted" role="status">Loading…</p>
{:then content}
	{#if content.kind === 'people'}
		{@render browsePeople(content)}
	{:else}
		{@render browseTitles(content)}
	{/if}
{:catch}
	<p class="empty muted" role="status">Couldn't load Browse.</p>
{/await}

{#if showBackToTop}
	<button type="button" class="back-to-top" onclick={scrollToTop}>↑ Back to top</button>
{/if}

<!-- svelte-ignore a11y_no_static_element_interactions -->
{#if ctxMenu}
	<div class="ctx-backdrop" onclick={closeCtx} oncontextmenu={(e) => { e.preventDefault(); closeCtx(); }}></div>
	<div class="ctx-menu" use:fitOnScreen style="left: {ctxMenu.x}px; top: {ctxMenu.y}px;">
		{#if !ctxMenu.result.unreleased}
		<button type="button" onclick={() => {
			const r = ctxMenu!.result;
			const t = watchTypeOf(r);
			goto(`/watch?title=${encodeURIComponent(r.title)}&type=${t}${r.year ? `&year=${r.year}` : ''}&auto=1`);
			closeCtx();
		}}>
			{pm ? p('▶ Watch') : '▶ Watch'}
		</button>
		{/if}
		<button type="button" onclick={() => { goto(link(ctxMenu!.result)); closeCtx(); }}>
			{pm ? p('View details') : 'View details'}
		</button>
		<hr />
		{#if have(ctxMenu.result)}
			{@const id = entryIdOf(ctxMenu.result)}
			{#if id}
				<button type="button" onclick={() => { goto(entryLink(id)); closeCtx(); }}>
					{pm ? p('View entry') : 'View entry'}
				</button>
			{/if}
			<hr />
			<button type="button" class="ctx-danger" onclick={() => { remove(ctxMenu!.result); closeCtx(); }}>
				{pm ? p('Remove from library') : 'Remove from library'}
			</button>
		{:else}
			<button type="button" onclick={() => { add(ctxMenu!.result, 'completed'); closeCtx(); }}>
				✓ {pm ? p('Add as completed') : 'Add as completed'}
			</button>
			<button type="button" onclick={() => { add(ctxMenu!.result, 'watching'); closeCtx(); }}>
				{pm ? p('Add as watching') : 'Add as watching'}
			</button>
			<button type="button" onclick={() => { add(ctxMenu!.result, 'planned'); closeCtx(); }}>
				{pm ? p('Add to watchlist') : 'Add to watchlist'}
			</button>
		{/if}
	</div>
{/if}

<style>
	.masthead {
		margin-bottom: 20px;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.masthead-eyebrow {
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: var(--accent);
	}

	.masthead-title {
		margin: 0;
		padding-bottom: 2px;
		font-family: var(--display);
		font-size: clamp(1.85rem, 4.4vw, 2.5rem);
		font-weight: 800;
		letter-spacing: -0.025em;
		line-height: 1.22;
		color: var(--ink);
	}

	.toolbar {
		margin-bottom: 14px;
	}

	.tabs {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
		margin-bottom: 22px;
		border-bottom: 1px solid var(--rule);
	}

	.cat-tabs {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-wrap: wrap;
	}

	.cat-tab {
		position: relative;
		border: none;
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: 0.92rem;
		font-weight: 600;
		padding: 10px 14px 12px;
		cursor: pointer;
		transition: color 0.14s ease;
	}

	.cat-tab:hover {
		color: var(--ink);
	}

	.cat-tab.active {
		color: var(--ink);
	}

	.cat-tab.active::after {
		content: '';
		position: absolute;
		left: 10px;
		right: 10px;
		bottom: -1px;
		height: 2.5px;
		border-radius: 2px 2px 0 0;
		background: var(--accent);
	}

	/* Pushed to the far end: a different question from which category. */
	.modes {
		margin-left: auto;
		margin-bottom: 8px;
		display: inline-flex;
		gap: 2px;
		background: var(--surface);
		border: 1px solid var(--rule);
		border-radius: 8px;
		padding: 2px;
	}

	.mode-btn {
		border: none;
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: 0.82rem;
		font-weight: 600;
		padding: 5px 12px;
		border-radius: 6px;
		cursor: pointer;
		transition: background 0.14s ease, color 0.14s ease;
	}

	.mode-btn:hover {
		color: var(--ink);
	}

	.mode-btn.active {
		background: var(--accent-bg);
		color: var(--accent);
	}

	.browse-toolbar {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-bottom: 18px;
	}

	.browse-toolbar select {
		width: auto;
		min-width: 130px;
		max-width: 220px;
	}

	.browse-filter-wrap {
		position: relative;
	}

	.browse-filter-trigger {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		white-space: nowrap;
	}

	.browse-filter-trigger.on {
		border-color: var(--accent);
		color: var(--accent);
	}

	.caret {
		font-size: 0.7rem;
		opacity: 0.7;
	}

	.browse-filter-panel {
		position: absolute;
		top: calc(100% + 6px);
		left: 0;
		z-index: 20;
		width: 260px;
		max-width: calc(100vw - 32px);
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
		padding: 12px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.browse-filter-panel select {
		width: 100%;
		min-width: 0;
		max-width: none;
	}

	.browse-filter-label {
		font-size: 0.7rem;
		font-weight: 600;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--ink-soft);
		margin: 0;
	}

	.browse-year-row {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.browse-year-row input {
		flex: 1;
		min-width: 0;
		font-size: 0.85rem;
		padding: 6px 8px;
	}

	.browse-year-dash {
		color: var(--ink-soft);
		font-size: 0.85rem;
	}

	.browse-adult {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 4px;
		font-size: 0.9rem;
		cursor: pointer;
	}

	.browse-filter-clear {
		background: none;
		border: none;
		border-top: 1px solid var(--rule);
		padding: 8px 0 0;
		color: var(--accent);
		font-size: 0.83rem;
		text-align: left;
		cursor: pointer;
	}

	@media (max-width: 560px) {
		.browse-toolbar select {
			flex: 1;
			min-width: 0;
		}

		/* The panel hangs from the toolbar's left edge: from the Filter button it ran off one side or the other. */
		.browse-toolbar {
			position: relative;
		}

		.browse-filter-wrap {
			position: static;
		}
	}

	.shelf .more {
		margin-top: 16px;
	}

	.end {
		font-size: 0.8rem;
		margin: 16px 0 0;
	}

	.msg {
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius-sm);
		padding: 9px 13px;
		margin: 0 0 18px;
		font-size: 0.88rem;
		background: var(--surface);
	}

	.msg a {
		color: var(--accent);
	}

	.bad {
		border-color: var(--accent);
		color: var(--accent);
	}

	.shelf {
		margin-bottom: 34px;
	}

	.shelf h2 {
		font-size: 1.02rem;
		margin: 0 0 14px;
	}

	.grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(calc(150px * var(--poster-scale, 1)), 1fr));
		gap: 24px 16px;
	}

	/* Phones: three across (owner, 2026-11-15: two was too few), the words under each a little smaller. */
	@media (max-width: 560px) {
		.grid {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 14px 10px;
		}
		.grid .name {
			font-size: 0.86rem;
		}
		.grid .sub {
			font-size: 0.72rem;
		}
		.grid .blurb {
			display: none;
		}
	}

	.card {
		position: relative;
	}

	.card-link {
		position: absolute;
		inset: 0;
		z-index: 1;
	}

	.card .added {
		position: relative;
		z-index: 2;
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

	.poster img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.card:hover .poster {
		border-color: var(--accent);
	}

	.hover-actions {
		position: absolute;
		bottom: 0;
		left: 0;
		right: 0;
		display: flex;
		gap: 4px;
		padding: 6px;
		background: linear-gradient(transparent, rgba(0, 0, 0, 0.85));
		z-index: 3;
		opacity: 0;
		transition: opacity 0.15s;
	}

	.card:hover .hover-actions {
		opacity: 1;
	}

	.hover-actions button {
		flex: 1;
		padding: 5px 4px;
		border: none;
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.18);
		color: #fff;
		font-size: 0.7rem;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}

	.hover-actions button:hover {
		background: var(--accent);
		color: var(--accent-ink);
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

	.card:hover .hover-remove { opacity: 1; }
	.hover-remove:hover { background: var(--danger, #c33); }

	.fallback {
		font-size: 1.8rem;
		opacity: 0.4;
	}

	/* Already yours: still there, but not what you came here to find. */
	.mine .poster img {
		opacity: 0.45;
	}

	.tick {
		position: absolute;
		top: 6px;
		right: 6px;
		background: var(--good);
		color: var(--paper);
		width: 22px;
		height: 22px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		font-size: 0.75rem;
		font-weight: 700;
	}

	.name {
		font-size: 0.9rem;
		font-weight: 600;
		line-height: 1.3;
		overflow-wrap: anywhere;
	}

	.card:hover .name {
		color: var(--accent);
	}

	.sub {
		font-size: 0.78rem;
		margin: 2px 0 0;
	}

	.blurb {
		font-size: 0.77rem;
		line-height: 1.5;
		color: var(--ink-soft);
		margin: 5px 0 0;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

.added {
		display: inline-block;
		margin-top: 8px;
		font-size: 0.76rem;
		color: var(--good);
		font-weight: 600;
	}

	.empty {
		margin-top: 34px;
	}

	.back-to-top {
		position: fixed;
		bottom: 28px;
		right: 28px;
		z-index: 50;
		padding: 10px 18px;
		border-radius: 100px;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
		box-shadow: 0 2px 12px rgba(0, 0, 0, 0.35);
		display: flex;
		align-items: center;
		gap: 6px;
		white-space: nowrap;
	}

	.back-to-top:hover {
		background: var(--accent);
		color: var(--accent-ink);
		border-color: var(--accent);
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
		background: var(--surface, #1e1e1e);
		border: 1px solid var(--rule, #333);
		border-radius: var(--radius-sm, 6px);
		padding: 4px 0;
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
	}

	.ctx-menu button {
		display: block;
		width: 100%;
		padding: 8px 14px;
		border: none;
		background: none;
		color: var(--ink, #ddd);
		text-align: left;
		font-size: 0.84rem;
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

	.ctx-danger { color: var(--danger, #c33) !important; }
	.ctx-danger:hover { background: var(--danger, #c33) !important; color: #fff !important; }

	/* ---- Actors tab ---- */

	.actor-none {
		font-size: 0.9rem;
		margin: 16px 0 0;
	}

	.actor-list {
		list-style: none;
		margin: 18px 0 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
		gap: 4px 16px;
	}

	.actor-list a {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px;
		border-radius: var(--radius-sm);
	}

	.actor-list a:hover {
		background: var(--surface);
	}

	.actor-list img,
	.noface {
		width: 46px;
		height: 46px;
		border-radius: 50%;
		object-fit: cover;
		border: 1px solid var(--rule);
		flex-shrink: 0;
	}

	.noface {
		display: grid;
		place-items: center;
		background: var(--surface-2);
		color: var(--ink-faint);
	}

	.actor-who {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.actor-name {
		font-weight: 600;
		font-size: 0.93rem;
	}

	.small {
		font-size: 0.76rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.trending {
		margin-top: 32px;
	}

	.trending-label {
		font-family: var(--body);
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
		margin: 0;
	}

	.trend-grid {
		list-style: none;
		margin: 14px 0 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
		gap: 18px 14px;
	}

	.trend-grid a {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		text-align: center;
		border-radius: var(--radius);
		padding: 8px 4px;
	}

	.trend-grid a:hover {
		background: var(--surface);
	}

	.trend-photo {
		width: 90px;
		height: 90px;
		border-radius: 50%;
		overflow: hidden;
		border: 2px solid var(--rule);
	}

	.trend-photo img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.trend-name {
		font-weight: 600;
		font-size: 0.88rem;
	}

	.trend-known {
		font-size: 0.74rem;
		line-height: 1.3;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.search-wrap {
		position: relative;
		width: 100%;
		display: flex;
		align-items: center;
	}

	.search-wrap input {
		width: 100%;
		padding-right: 92px;
	}

	.shelf-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin: 0 0 18px;
	}

	.shelf-pill {
		padding: 6px 13px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--surface);
		color: var(--ink-soft);
		font-size: 0.84rem;
		font-weight: 500;
		cursor: pointer;
		transition: border-color 0.14s ease, color 0.14s ease, background 0.14s ease;
	}

	.shelf-pill:hover {
		border-color: var(--rule-firm);
		color: var(--ink);
	}

	.shelf-pill.active {
		border-color: var(--accent);
		background: var(--accent-bg);
		color: var(--accent);
	}

	.search-kbd {
		position: absolute;
		right: 12px;
		padding: 1px 6px;
		font-size: 0.72rem;
		font-family: inherit;
		color: var(--ink-faint);
		background: var(--surface-2);
		border: 1px solid var(--rule);
		border-radius: 4px;
		pointer-events: none;
	}

	.results-meta {
		margin: 0 0 12px;
	}

	.lib-chip {
		display: inline-block;
		margin-left: 6px;
		padding: 1px 7px;
		font-size: 0.68rem;
		font-weight: 600;
		border-radius: 999px;
		background: var(--accent-soft, rgba(232, 93, 154, 0.14));
		color: var(--accent);
		vertical-align: middle;
	}

	.scroll-sentinel {
		padding: 18px 0;
		text-align: center;
	}
</style>
