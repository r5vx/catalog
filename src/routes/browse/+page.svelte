<script module lang="ts">
	import type { SearchResult } from '$lib/server/metadata/types';
	import type { MangaBrowseCard } from '$lib/manga';

	type BrowseResult = SearchResult | MangaBrowseCard;
	type BrowseShelf = { key: string; label: string; results: BrowseResult[]; page: number; next?: boolean };

	let returnToShelf: {
		href: string;
		scroll: number;
		extra: Record<string, BrowseResult[]>;
		at: Record<string, number>;
		shelfMode: Record<string, string>;
		ended: Record<string, boolean>;
		manga: { q: string; results: BrowseResult[] } | null;
	} | undefined;
</script>

<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { initialsOf, letterColor } from '$lib/avatarColor';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { mangaGenres, mangaSorts, mangaStatuses, mangaTags, mangaTitleKey } from '$lib/manga';
	import { withBack } from '$lib/back';
	import { onReachBottom } from '$lib/infiniteScroll';
	import BrowseCard from '$lib/BrowseCard.svelte';
	import BrowseLayout from '$lib/BrowseLayout.svelte';
	import BrowseFilter from '$lib/BrowseFilter.svelte';
	import { watchTypeOf } from '$lib/watchType';
	import MoreButton from '$lib/MoreButton.svelte';
	import MoreLikeThis from '$lib/MoreLikeThis.svelte';
	import { addToListItem } from '$lib/listBox.svelte';
	import { mangaListKeyFrom } from '$lib/lists';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import { afterNavigate, beforeNavigate, goto, invalidateAll, preloadData } from '$app/navigation';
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
		{ value: 'comics', label: 'Manga & Webtoons' },
		{ value: 'actors', label: 'Actors' }
	];

	const SORTS = [
		{ value: '', label: 'Trending' },
		{ value: 'vote_count', label: 'Most voted' },
		{ value: 'vote_average', label: 'Highest rated' },
		{ value: 'popularity', label: 'All-time popular' },
		{ value: 'release_date_desc', label: 'Newest first' },
		{ value: 'release_date_asc', label: 'Oldest first' }
	];

	const ACTOR_SORTS = [
		{ value: '', label: 'Trending' },
		{ value: 'popular', label: 'Most popular of all time' }
	];

	const ACTOR_ROLES = [
		{ value: '', label: 'All people' },
		{ value: 'live', label: 'Live-action actors' },
		{ value: 'voice', label: 'Voice actors' },
		{ value: 'directing', label: 'Directors' },
		{ value: 'writing', label: 'Writers' }
	];

	const ACTOR_LANGS = [
		{ value: '', label: 'Any language' },
		{ value: 'en', label: 'English' },
		{ value: 'ja', label: 'Japanese' },
		{ value: 'ko', label: 'Korean' },
		{ value: 'zh', label: 'Chinese' },
		{ value: 'fr', label: 'French' },
		{ value: 'es', label: 'Spanish' },
		{ value: 'hi', label: 'Hindi' }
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
	function paramUrl(key: string, value: string) {
		const params = new URLSearchParams(window.location.search);
		if (key === 'cat' && (value === 'comics') !== (data.cat === 'comics'))
			for (const filter of ['mode', 'from', 'to', 'year', 'sort', 'genre', 'genres', 'xgenres', 'tags', 'xtags', 'kind', 'status', 'page']) params.delete(filter);
		if (key !== 'cat' && data.cat === 'comics') params.delete('page');
		if (value) params.set(key, value);
		else params.delete(key);
		return `/browse?${params.toString()}`;
	}

	function setParam(key: string, value: string) {
		goto(paramUrl(key, value), { keepFocus: true, noScroll: true });
	}

	function preloadComics() {
		if (data.cat !== 'comics' && !data.q) void preloadData(paramUrl('cat', 'comics')).catch(() => {});
	}

	function setParams(pairs: Record<string, string>) {
		const params = new URLSearchParams(window.location.search);
		if (data.cat === 'comics') params.delete('page');
		for (const [k, v] of Object.entries(pairs)) {
			if (v) params.set(k, v);
			else params.delete(k);
		}
		goto(`?${params.toString()}`, { keepFocus: true, noScroll: true });
	}

	let yearFromInput = $state<number | undefined>(untrack(() => data.yearFrom ?? (data.comics?.yearFrom || undefined)));
	let yearToInput = $state<number | undefined>(untrack(() => data.yearTo ?? (data.comics?.yearTo || undefined)));

	$effect(() => { yearFromInput = data.yearFrom ?? (data.comics?.yearFrom || undefined); });
	$effect(() => { yearToInput = data.yearTo ?? (data.comics?.yearTo || undefined); });

	function applyYears() {
		setParams({ from: String(yearFromInput ?? ''), to: String(yearToInput ?? ''), year: '' });
	}

	const browseFilterCount = $derived((data.genre ? 1 : 0) + (data.yearFrom || data.yearTo ? 1 : 0));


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
		typing = setTimeout(() => setParam('q', searchText), 180);
	}
	/** Enter searches at once, without waiting for the pause. */
	function onSearchKey(event: KeyboardEvent) {
		if (event.key !== 'Enter' || searchText.trim() === data.q) return;
		clearTimeout(typing);
		setParam('q', searchText);
	}

	function onBrowseKeydown(e: KeyboardEvent) {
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
	/** Clicked but still waiting for the server (adding fetches its details): the card says so at once. */
	let adding = $state<Record<string, boolean>>({});
	let justRemoved = $state<Set<number>>(new Set());
	let problem = $state('');
	let extraActors = $state<{ id: number; name: string; photo: string; knownFor: string }[]>([]);
	let actorPage = $state(0);
	let actorLoading = $state(false);
	let actorEnded = $state(false);
	let actorFailed = $state(false);

	function uniqueActors<T extends { id: number }>(base: T[], extra: T[]): T[] {
		const seen = new Set<number>();
		const out: T[] = [];
		for (const p of base) {
			if (!seen.has(p.id)) { seen.add(p.id); out.push(p); }
		}
		for (const p of extra) {
			if (!seen.has(p.id)) { seen.add(p.id); out.push(p); }
		}
		return out;
	}

	$effect(() => {
		void data.cat;
		void data.q;
		void data.actorRole;
		void data.actorSort;
		void data.actorLang;
		extraActors = [];
		actorPage = data.cat === 'actors' && !data.q && (data.actorRole || data.actorSort === 'popular' || data.actorLang) ? 1 : 0;
		actorEnded = false;
		actorFailed = false;
	});

	async function moreActors(existingIds: Set<number>) {
		if (actorLoading || actorEnded) return;
		actorLoading = true;
		actorFailed = false;
		const next = actorPage + 1;
		try {
			const roleParam = data.actorRole ? `&role=${encodeURIComponent(data.actorRole)}` : '';
			const sortParam = data.actorSort === 'popular' ? '&sort=popular' : '';
			const langParam = data.actorLang ? `&lang=${encodeURIComponent(data.actorLang)}` : '';
			const res = await fetch(`/api/browse?cat=actors&page=${next}${roleParam}${sortParam}${langParam}`);
			if (!res.ok) {
				actorFailed = true;
				return;
			}
			const body = (await res.json()) as { people?: { id: number; name: string; photo: string; knownFor: string }[]; next?: boolean };
			const seen = new Set([...existingIds, ...extraActors.map((p) => p.id)]);
			const fresh = (body.people ?? []).filter((p) => !seen.has(p.id));
			if (fresh.length) extraActors = [...extraActors, ...fresh];
			actorPage = next;
			if (!body.next || fresh.length === 0) actorEnded = true;
		} catch {
			actorFailed = true;
		} finally {
			actorLoading = false;
		}
	}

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

	/* Manga are kept apart from the rest of the library: by name and AniList number, with a status. */

	const mangaNames = $derived(new Set(data.manga.names));
	const mangaIds = $derived(new Set(data.manga.ids));
	/** Put in the library from here since the page opened, by card. */
	let mangaAdded = $state<Record<string, boolean>>({});

	/** What a card's manga goes by on its own page. */
	function mangaOf(result: MangaBrowseCard) {
		const url = new URL(result.href, location.href);
		const number = (key: string) => Number(url.searchParams.get(key)) || undefined;
		return { title: decodeURIComponent(url.pathname.slice('/manga/'.length)), year: number('year'), metaId: number('meta') };
	}

	function haveManga(result: MangaBrowseCard): boolean {
		const { title, metaId } = mangaOf(result);
		return mangaAdded[result.key] ?? (mangaNames.has(mangaTitleKey(title)) || (metaId !== undefined && mangaIds.has(metaId)));
	}

	async function addManga(result: MangaBrowseCard, status: 'watching' | 'planned' | 'completed') {
		problem = '';
		const response = await fetch('/api/manga/library', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ...mangaOf(result), cover: result.posterUrl, status })
		}).catch(() => null);
		if (response?.ok) mangaAdded = { ...mangaAdded, [result.key]: true };
		else problem = response ? 'That could not be added. Try again in a moment.' : 'That could not be added — no connection.';
	}

	/** Only for one added just now: taking out one that's been read loses its place, so that's on its own page. */
	async function removeManga(result: MangaBrowseCard) {
		problem = '';
		const response = await fetch('/api/manga', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ title: mangaOf(result).title })
		}).catch(() => null);
		if (response?.ok) mangaAdded = { ...mangaAdded, [result.key]: false };
		else problem = 'That could not be removed. Try again in a moment.';
	}

	let ctxMenu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	function showCardMenu(event: MouseEvent, items: MenuItem[]) {
		ctxMenu = { at: menuAt(event, items.length), items };
	}

	function onCardContext(event: MouseEvent, result: BrowseResult) {
		const spot = { x: event.clientX, y: event.clientY };
		if (result.source === 'manga') {
			showCardMenu(event, [
				{ label: '▶ Read', run: () => void goto(withBack(result.href + (result.href.includes('?') ? '&' : '?') + 'read=1', here)) },
				{ label: 'View details', run: () => void goto(link(result)) },
				...addToListItem({ key: mangaListKeyFrom(result.href) ?? '', title: result.title, year: result.year, type: 'manga', poster: result.posterUrl }, spot),
				...(mangaAdded[result.key]
					? ['-' as const, { label: 'Remove from library', danger: true, run: () => void removeManga(result) }]
					: haveManga(result)
						? []
						: ['-' as const,
							{ label: '✓ Add as completed', run: () => void addManga(result, 'completed') },
							{ label: 'Add as reading', run: () => void addManga(result, 'watching') },
							{ label: 'Add to Want to read', run: () => void addManga(result, 'planned') }])
			]);
			return;
		}
		const id = entryIdOf(result);
		const label = (text: string) => pm ? p(text) : text;
		const items: MenuItem[] = [];
		if (!result.unreleased) items.push({ label: label('▶ Watch'), run: () => {
			void goto(`/watch?title=${encodeURIComponent(result.title)}&type=${watchTypeOf(result)}${result.year ? `&year=${result.year}` : ''}&auto=1`);
		} });
		items.push(
			{ label: label('View details'), run: () => void goto(link(result)) },
			...addToListItem({ key: keyOf(result), title: result.title, year: result.year, type: watchTypeOf(result), poster: posterOf(result) }, spot),
			'-'
		);
		if (id) items.push(
			{ label: label('View entry'), run: () => void goto(entryLink(id)) }, '-',
			{ label: label('Remove from library'), danger: true, run: () => void remove(result) }
		);
		else items.push(
			{ label: '✓ ' + label('Add as completed'), run: () => void add(result, 'completed') },
			{ label: label('Add as watching'), run: () => void add(result, 'watching') },
			{ label: label('Add to watchlist'), run: () => void add(result, 'planned') }
		);
		showCardMenu(event, items);
	}

	const comics = $derived(data.comics);
	const options = (label: string, entries: [string, string][]) => [{ value: '', label }, ...entries.map(([value, label]) => ({ value, label }))];
	const COMIC_GENRES = options('Any genre', mangaGenres.map(genre => [genre, genre]));
	const COMIC_SORTS = options('Trending', Object.entries(mangaSorts).filter(([value]) => value !== 'trending'));
	const COMIC_SEARCH_SORTS = options('Best match', Object.entries(mangaSorts));
	const COMIC_TYPES = options('All types', [['JP', 'Manga'], ['KR', 'Manhwa'], ['CN', 'Manhua'], ['webtoon', 'Webtoon']]);
	const COMIC_STATUSES = options('All statuses', Object.entries(mangaStatuses));
	const comicFilterCount = $derived(comics
		? (comics.genre ? 1 : 0) + comics.genres.length + comics.excludeGenres.length
			+ comics.tags.length + comics.excludeTags.length
			+ (comics.kind ? 1 : 0) + (comics.status ? 1 : 0) + (comics.yearFrom || comics.yearTo ? 1 : 0)
		: 0);

	// Tri-state toggle: neutral -> include -> exclude -> neutral
	function cycleChip(value: string, incParam: string, excParam: string, incList: string[], excList: string[]) {
		const isInc = incList.includes(value);
		const isExc = excList.includes(value);
		let nextInc = incList.filter((v) => v !== value);
		let nextExc = excList.filter((v) => v !== value);
		if (!isInc && !isExc) nextInc = [...nextInc, value];
		else if (isInc) nextExc = [...nextExc, value];
		setParams({ [incParam]: nextInc.join(','), [excParam]: nextExc.join(',') });
	}

	const comicIncludeGenres = $derived(comics ? [...new Set([...(comics.genre ? [comics.genre] : []), ...comics.genres])] : []);
	const mediaIncludeGenres = $derived([...new Set([...(data.genre ? [String(data.genre)] : []), ...(data.genres ?? []).map(String)])]);
	const mediaExcludeGenres = $derived((data.excludeGenres ?? []).map(String));
	const allComicTags = $derived(comics ? [...new Set([...comics.tags, ...comics.excludeTags, ...mangaTags])] : [...mangaTags]);
	let tagSearch = $state('');
	let showAllTags = $state(false);
	const INITIAL_TAG_COUNT = 18;
	const filteredComicTags = $derived.by(() => {
		const q = tagSearch.trim().toLowerCase();
		if (!q) return allComicTags;
		return allComicTags.filter((t) => {
			const lower = t.toLowerCase();
			if (lower.includes(q)) return true;
			if (q === 'bl' && lower === "boys' love") return true;
			if (q === 'gl' && lower === 'yuri') return true;
			if ((q === 'yaoi' || q === 'shounen ai') && lower === "boys' love") return true;
			if ((q === 'shoujo ai') && lower === 'yuri') return true;
			return false;
		});
	});
	const visibleComicTags = $derived.by(() => {
		if (tagSearch.trim() || showAllTags || filteredComicTags.length <= INITIAL_TAG_COUNT) return filteredComicTags;
		return filteredComicTags.slice(0, INITIAL_TAG_COUNT);
	});

	async function add(result: SearchResult, status: string) {
		const cardKey = keyOf(result);
		if (adding[cardKey]) return;
		problem = '';
		adding = { ...adding, [cardKey]: true };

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
		} finally {
			if (adding[cardKey]) {
				const next = { ...adding };
				delete next[cardKey];
				adding = next;
			}
		}
	}

	type ResolvedContent = Awaited<typeof data.content>;
	let resolvedContent = $state.raw<ResolvedContent | null>(null);
	let resolvedCat = $state<string>(data.cat);
	/** The search the results on screen are for: while a new one is on its way, the old ones stay as they are. */
	let resolvedQ = $state(untrack(() => data.q));
	let contentPending = $state(true);
	let contentFailed = $state(false);
	$effect(() => {
		const req = data.content;
		const nextCat = data.cat;
		const nextQ = data.q;
		let cancelled = false;
		if (nextCat !== resolvedCat) {
			resolvedContent = null;
			resolvedCat = nextCat;
		}
		contentPending = true;
		contentFailed = false;
		Promise.resolve(req).then(
			(val) => {
				if (cancelled) return;
				resolvedContent = val;
				resolvedCat = nextCat;
				resolvedQ = nextQ;
				contentPending = false;
			},
			() => {
				if (cancelled) return;
				contentFailed = true;
				contentPending = false;
			}
		);
		return () => {
			cancelled = true;
		};
	});

	/* ------------------------------------ rarer manga, in a search for everything */

	/**
	 * The well-known ones come with the films and shows. The rest are asked for by themselves once
	 * those have been up for half a second: manga sites take longer, and allow fewer questions than
	 * there are letters in a title. They go last, so nothing you're looking at moves when they come.
	 */
	let mangaFound = $state.raw<{ q: string; results: BrowseResult[] } | null>(null);
	let mangaLooking = $state(false);
	const rarerManga = $derived(mangaFound && !resolvedCat && mangaFound.q === resolvedQ ? mangaFound.results : []);
	$effect(() => {
		const q = resolvedQ;
		mangaLooking = false;
		if (resolvedCat || contentPending || q.length < 2 || untrack(() => mangaFound?.q) === q) return;
		const request = new AbortController();
		mangaLooking = true;
		const timer = setTimeout(async () => {
			const answer = await fetch(`/api/browse?cat=comics&quick=1&q=${encodeURIComponent(q)}`, { signal: request.signal })
				.then((response) => (response.ok ? response.json() : null))
				.catch(() => null);
			if (request.signal.aborted) return;
			mangaFound = { q, results: (answer?.results ?? []).slice(0, 24) };
			mangaLooking = false;
		}, 500);
		return () => {
			clearTimeout(timer);
			request.abort();
		};
	});

	/* ------------------------------------------------------- show me more */

	/**
	 * Pages loaded on top of the first, per shelf.
	 *
	 * The server sends page one so the page renders with something on it; every
	 * "Show more" after that appends rather than reloading, because the whole
	 * point is to keep going without losing what you were already looking at.
	 */
	let extra = $state<Record<string, BrowseResult[]>>({});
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
	const shelfView = $derived(JSON.stringify([data.q, data.cat, data.mode, data.sort, data.yearFrom, data.yearTo, data.genre, data.adult, data.groupFilms, comics]));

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
	const onceEach = (list: BrowseResult[]) => {
		const seen = new Set<string>();
		return list.filter((one) => !seen.has(one.key) && Boolean(seen.add(one.key)));
	};
	const shelfResults = (shelf: BrowseShelf) => onceEach([
		...shelf.results,
		...(extra[shelf.key] ?? [])
	]);

	function uniqueShelfLists(shelves: BrowseShelf[]): BrowseResult[][] {
		// Deduplicate across shelves in round-robin order so titles shared between TV and Anime
		// never steal slots from one shelf or create unbalanced clusters.
		const seen = new Set<string>();
		const ordered = shelves.map((s) => shelfResults(s));
		const pools: BrowseResult[][] = shelves.map(() => []);
		const cursors = shelves.map(() => 0);
		let progressed = true;
		while (progressed) {
			progressed = false;
			for (let s = 0; s < ordered.length; s++) {
				const src = ordered[s];
				while (cursors[s] < src.length && seen.has(src[cursors[s]].key)) cursors[s]++;
				if (cursors[s] < src.length) {
					const item = src[cursors[s]++];
					seen.add(item.key);
					pools[s].push(item);
					progressed = true;
				}
			}
		}
		return pools;
	}

	function interleaveShelves(shelves: BrowseShelf[]): BrowseResult[] {
		const pools = uniqueShelfLists(shelves);
		const activeLengths = shelves
			.map((s, idx) => (!ended[s.key] && !('next' in s && s.next === false) ? pools[idx].length : null))
			.filter((n): n is number => n !== null && n > 0);
		// Cap at the shortest active shelf so a denser shelf (e.g. Anime returning ~2x items/page)
		// never dumps an unbroken wall at the bottom before Films/TV load their next page.
		const limit = activeLengths.length > 0
			? Math.min(...activeLengths)
			: Math.max(0, ...pools.map((p) => p.length));
		const merged: BrowseResult[] = [];
		for (let i = 0; i < limit; i++) {
			for (const pool of pools) {
				if (i < pool.length) merged.push(pool[i]);
			}
		}
		return merged;
	}

	async function moreAll(shelves: BrowseShelf[]) {
		const active = shelves.filter((s) => (!('next' in s) || s.next !== false) && !ended[s.key]);
		if (!active.length) return;
		const pools = uniqueShelfLists(shelves);
		const activeCounts = active.map((s) => pools[shelves.indexOf(s)].length);
		const minCount = Math.min(...activeCounts);
		const toFetch = active.filter((s) => pools[shelves.indexOf(s)].length <= minCount + 25);
		await Promise.all((toFetch.length ? toFetch : active).map((s) => more(s)));
	}

	/**
	 * Three pages at a time, asked for together (one after another, a slow site made each click
	 * wait for all three in turn). Twenty seconds at most: what doesn't come back by then leaves
	 * the button to try again, rather than saying that's everything.
	 */
	async function more(shelf: BrowseShelf) {
		if (pendingPages.has(shelf.key)) return;
		const request = new AbortController();
		const view = shelfView;
		pendingPages.set(shelf.key, request);
		loading[shelf.key] = true;
		failed = { ...failed, [shelf.key]: false };
		// (A manga page is 50 titles, the others' are 20.)
		const PAGES_PER_CLICK = shelf.key === 'comics' || shelf.key === 'manga' ? 1 : 4;

		const pageOf = async (n: number, mode: string): Promise<{ results?: BrowseResult[]; next?: boolean }> => {
			const params = shelf.key === 'comics' ? new URLSearchParams(page.url.search) : new URLSearchParams({ mode });
			params.set('cat', shelf.key);
			params.set('page', String(n));
			if (shelf.key !== 'comics') {
				if (data.sort) params.set('sort', data.sort);
				if (data.yearFrom) params.set('from', String(data.yearFrom));
				if (data.yearTo) params.set('to', String(data.yearTo));
				if (data.genre) params.set('genre', String(data.genre));
				if (data.genres?.length) params.set('genres', data.genres.join(','));
				if (data.excludeGenres?.length) params.set('xgenres', data.excludeGenres.join(','));
			}
			for (let attempt = 0; attempt < 2; attempt++) {
				const response = await fetch('/api/browse?' + params, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]) });
				if (response.ok) return response.json();
				if (attempt === 0 && !request.signal.aborted && (response.status === 429 || response.status >= 500)) {
					await new Promise((r) => setTimeout(r, 1500));
					continue;
				}
				throw new Error(String(response.status));
			}
			throw new Error('retry');
		};

		try {
			const already = new Set(shelfResults(shelf).map((one) => one.key));
			let currentPage = at[shelf.key] ?? shelf.page;
			let mode = shelfMode[shelf.key] ?? data.mode;
			let fresh: BrowseResult[] = [];
			let next: boolean | undefined;

			// Anime runs out of what's trending quickly; then it carries on with the all-time list,
			// from its first page (it went on at trending's page number, so the best-known were skipped).
			for (let round = 0; round < 2 && fresh.length === 0; round++) {
				const numbers = Array.from({ length: PAGES_PER_CLICK }, (_, i) => currentPage + 1 + i);
				const pages = await Promise.all(numbers.map((n) => pageOf(n, mode)));
				if (request.signal.aborted || view !== shelfView) return;
				currentPage = numbers.at(-1)!;
				next = pages.at(-1)?.next;
				fresh = pages.flatMap(p => p.results ?? []).filter((one) => {
					if (already.has(one.key)) return false;
					already.add(one.key);
					return true;
				});
				if (fresh.length === 0 && shelf.key === 'anime' && mode === 'trending' && !data.sort) {
					mode = 'popular';
					currentPage = 0;
				} else break;
			}

			if (fresh.length > 0 || next === true) {
				extra = { ...extra, [shelf.key]: [...(extra[shelf.key] ?? []), ...fresh] };
				at = { ...at, [shelf.key]: currentPage };
				shelfMode = { ...shelfMode, [shelf.key]: mode };
			}
			if (next === false || (!fresh.length && next !== true)) {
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

	const link = (result: BrowseResult) => withBack(result.source === 'manga' ? result.href
		: `/title/${result.source}/${encodeURIComponent(result.sourceId)}`, here);
	const entryLink = (id: number) => `/entry/${id}?back=${encodeURIComponent(here)}`;

	beforeNavigate(({ to, type }) => {
		if (type === 'popstate' || to?.route.id !== '/browse') clearTimeout(typing);
		if (to?.url.searchParams.get('back') === here &&
			(to.route.id === '/title/[source]/[id]' || to.route.id === '/entry/[id]' || to.route.id === '/manga/[title]')) {
			returnToShelf = { href: here, scroll: window.scrollY, extra, at, shelfMode, ended, manga: mangaFound };
		} else if (to?.route.id !== '/browse') {
			returnToShelf = undefined;
		}
	});

	afterNavigate(async ({ from, to, type }) => {
		if (type === 'popstate') searchText = data.q;
		const saved = returnToShelf;
		returnToShelf = undefined;
		if (!saved || !to || saved.href !== to.url.pathname + to.url.search ||
			(from?.route.id !== '/title/[source]/[id]' && from?.route.id !== '/entry/[id]' && from?.route.id !== '/manga/[title]')) return;

		extra = saved.extra;
		at = saved.at;
		shelfMode = saved.shelfMode;
		ended = saved.ended;
		mangaFound = saved.manga;
		const content = data.content;
		await content.catch(() => {});
		await tick();
		if (data.content === content && here === saved.href) window.scrollTo(0, saved.scroll);
	});
</script>

<svelte:window onkeydown={onBrowseKeydown} />
<svelte:head><title>{pm ? p('alt:Browse') : 'Browse'} · {pm ? p('alt:Catalog') : 'Catalog'}</title></svelte:head>

<BackBar />

<BrowseLayout
	accent={data.cat === 'movies' ? '#f59e0b' : data.cat === 'tv' ? '#38bdf8' : data.cat === 'anime' ? '#fb7185' : data.cat === 'comics' ? '#a855f7' : data.cat === 'actors' ? '#34d399' : undefined}
	headingStyle={data.browseHeadingStyle}
	headingColor={data.browseHeadingColor}
	tabKey={data.cat || 'all'}
	title={data.cat === 'comics' ? 'Manga & Webtoons' : pm
			? p('alt:Browse everything')
			: data.cat === 'movies'
				? 'Movies'
				: data.cat === 'tv'
					? 'TV Shows'
					: data.cat === 'anime'
						? 'Anime'
						: data.cat === 'actors'
							? 'People'
							: 'Explore Catalog'}>
	{#snippet search()}
		<input
			type="search"
			placeholder={data.cat === 'comics' ? 'Search manga & webtoons…' : data.cat === 'actors' ? (pm ? p('alt:Search actors…') : "Search actors, directors, composers…") : (pm ? p('alt:Search for anything…') : "Search for anything… (press /)")}
			bind:this={searchEl}
			bind:value={searchText}
			oninput={onSearch}
			onkeydown={onSearchKey}
			aria-label={data.cat === 'comics' ? 'Search manga & webtoons' : data.cat === 'actors' ? "Search actors" : "Search every title"}
		/>
		{#if !searchText}
			<kbd class="search-kbd" aria-hidden="true">/</kbd>
		{/if}
	{/snippet}
	{#snippet toolbar()}

<nav class="tabs">
	<div class="cat-tabs">
		{#each TABS as tab (tab.value)}
			<button
				type="button"
				class="cat-tab"
				class:active={data.cat === tab.value}
				aria-pressed={data.cat === tab.value}
				onpointerenter={tab.value === 'comics' ? preloadComics : undefined}
				onfocus={tab.value === 'comics' ? preloadComics : undefined}
				onclick={() => setParam('cat', tab.value)}
			>
				{pm ? p(tab.label) : tab.label}
			</button>
		{/each}
	</div>
</nav>

{#if comics || !data.q || data.cat === 'actors'}
	<div class="browse-toolbar">
		{#if data.cat === 'actors'}
			<SelectMenu
				ariaLabel="Sort people by"
				options={ACTOR_SORTS}
				value={data.actorSort === 'popular' ? 'popular' : ''}
				onchange={(next) => setParam('sort', next)}
			/>
			<SelectMenu
				ariaLabel="Filter by role"
				options={ACTOR_ROLES}
				value={data.actorRole || ''}
				onchange={(next) => setParam('role', next)}
			/>
			<SelectMenu
				ariaLabel="Filter by language"
				options={ACTOR_LANGS}
				value={data.actorLang || ''}
				onchange={(next) => setParam('lang', next)}
			/>
		{:else}
		<SelectMenu
			ariaLabel="Sort by"
			options={comics ? (comics.query ? COMIC_SEARCH_SORTS : COMIC_SORTS) : SORTS}
			value={comics ? (!comics.query && comics.sort === 'trending' ? '' : comics.sort) : (data.sort || '')}
			onchange={(next) => setParam('sort', next)}
		/>

		<BrowseFilter
			count={comics ? comicFilterCount : browseFilterCount + (data.genres?.length ?? 0) + (data.excludeGenres?.length ?? 0)}
			clear={() => setParams(comics
				? { genre: '', genres: '', xgenres: '', tags: '', xtags: '', kind: '', status: '', from: '', to: '', year: '' }
				: { genre: '', genres: '', xgenres: '', from: '', to: '' })}>
					<div class="browse-filter-head">
						<span class="browse-filter-label">Genres</span>
						<span class="browse-filter-hint">Click once to include · again to exclude</span>
					</div>
					<div class="tri-chips" role="group" aria-label="Include or exclude genres">
						{#if comics}
							{#each mangaGenres as g (g)}
								{@const isInc = comicIncludeGenres.includes(g)}
								{@const isExc = comics.excludeGenres.includes(g)}
								<button type="button" class="tri-chip" class:inc={isInc} class:exc={isExc}
									title={isInc ? `Including ${g} (click to exclude)` : isExc ? `Excluding ${g} (click to clear)` : `Include ${g}`}
									onclick={() => {
										const baseInc = comicIncludeGenres;
										const isIncNow = baseInc.includes(g);
										const isExcNow = comics.excludeGenres.includes(g);
										let nextInc = baseInc.filter((v) => v !== g);
										let nextExc = comics.excludeGenres.filter((v) => v !== g);
										if (!isIncNow && !isExcNow) nextInc = [...nextInc, g];
										else if (isIncNow) nextExc = [...nextExc, g];
										setParams({ genre: '', genres: nextInc.join(','), xgenres: nextExc.join(',') });
									}}>
									{#if isInc}<span class="tri-mark">+</span>{:else if isExc}<span class="tri-mark">✕</span>{/if}{g}
								</button>
							{/each}
						{:else}
							{#each GENRES.filter((g) => g.value) as g (g.value)}
								{@const isInc = mediaIncludeGenres.includes(g.value)}
								{@const isExc = mediaExcludeGenres.includes(g.value)}
								<button type="button" class="tri-chip" class:inc={isInc} class:exc={isExc}
									title={isInc ? `Including ${g.label} (click to exclude)` : isExc ? `Excluding ${g.label} (click to clear)` : `Include ${g.label}`}
									onclick={() => {
										const isIncNow = mediaIncludeGenres.includes(g.value);
										const isExcNow = mediaExcludeGenres.includes(g.value);
										let nextInc = mediaIncludeGenres.filter((v) => v !== g.value);
										let nextExc = mediaExcludeGenres.filter((v) => v !== g.value);
										if (!isIncNow && !isExcNow) nextInc = [...nextInc, g.value];
										else if (isIncNow) nextExc = [...nextExc, g.value];
										setParams({ genre: '', genres: nextInc.join(','), xgenres: nextExc.join(',') });
									}}>
									{#if isInc}<span class="tri-mark">+</span>{:else if isExc}<span class="tri-mark">✕</span>{/if}{g.label}
								</button>
							{/each}
						{/if}
					</div>

					{#if comics}
						<div class="browse-filter-head">
							<span class="browse-filter-label">Tags</span>
							<span class="browse-filter-hint">Click once to include · again to exclude</span>
						</div>
						<input
							type="search"
							class="tag-search-input"
							placeholder="Search tags (e.g. BL, Yuri, Villainess, Isekai)…"
							bind:value={tagSearch}
							aria-label="Filter tags"
						/>
						<div class="tri-chips tags-box" role="group" aria-label="Include or exclude tags">
							{#each visibleComicTags as t (t)}
								{@const isInc = comics.tags.includes(t)}
								{@const isExc = comics.excludeTags.includes(t)}
								<button type="button" class="tri-chip" class:inc={isInc} class:exc={isExc}
									title={isInc ? `Including ${t} (click to exclude)` : isExc ? `Excluding ${t} (click to clear)` : `Include ${t}`}
									onclick={() => cycleChip(t, 'tags', 'xtags', comics.tags, comics.excludeTags)}>
									{#if isInc}<span class="tri-mark">+</span>{:else if isExc}<span class="tri-mark">✕</span>{/if}{t}
								</button>
							{/each}
						</div>
						{#if !tagSearch.trim() && filteredComicTags.length > INITIAL_TAG_COUNT}
							<button type="button" class="tags-more-btn" onclick={() => (showAllTags = !showAllTags)}>
								{showAllTags ? 'Show fewer tags' : `Show all ${filteredComicTags.length} tags`}
							</button>
						{/if}
					{/if}

					<label class="browse-filter-label">Year range</label>
					<div class="browse-year-row">
						<input type="number" min="1900" max="2030" placeholder="From" aria-label="From year" bind:value={yearFromInput} onchange={applyYears} />
						<span class="browse-year-dash">–</span>
						<input type="number" min="1900" max="2030" placeholder="To" aria-label="To year" bind:value={yearToInput} onchange={applyYears} />
					</div>

					{#if comics}
						<span class="browse-filter-label">Type</span>
						<SelectMenu ariaLabel="Type" fullWidth={true} value={comics.kind} options={COMIC_TYPES} onchange={v => setParam('kind', v)} />
						<span class="browse-filter-label">Status</span>
						<SelectMenu ariaLabel="Status" fullWidth={true} value={comics.status} options={COMIC_STATUSES} onchange={v => setParam('status', v)} />
					{/if}

					{#if data.allowAdultFilter}
						<label class="browse-adult">
							<input type="checkbox" checked={data.adult} disabled={savingAdult} onchange={(e) => setAdult(e.currentTarget.checked)} />
							Show 18+
						</label>
					{/if}
					{#if !comics}
						<label class="browse-adult" title="Hide franchise anime movies from browse lists and keep them under their series' Specials tab">
							<input type="checkbox" checked={data.groupFilms} disabled={savingAdult} onchange={(e) => setGroupFilms(e.currentTarget.checked)} />
							Hide franchise anime movies
						</label>
					{/if}
		</BrowseFilter>
		{/if}

		{#if comics || data.tmdbEnabled}
			<RandomPick
				cat={data.cat}
				genre={data.genre}
				genreName={GENRES.find((g) => g.value === String(data.genre ?? ''))?.label ?? ''}
				genreOptions={comics ? COMIC_GENRES : GENRES}
			/>
		{/if}
	</div>
{/if}

{/snippet}

{#snippet children()}
{#if !data.tmdbEnabled && data.cat !== 'comics'}
	<p class="msg" role="status">
		Without a TMDB key this only finds anime. <a href="/settings/services">Add one</a> and films
		and series appear here too.
	</p>
{/if}

{#if problem}
	<p class="msg bad" role="alert">{problem}</p>
{/if}

{#snippet browsePeople(content: Extract<Awaited<PageData['content']>, { kind: 'people' }>)}
	{#if resolvedQ && resolvedQ.length >= 2}
		{#if content.people.length === 0}
			<p class="muted actor-none">No one found for "{resolvedQ}".</p>
		{:else}
			<p class="results-meta faint small tabular">
				{content.people.length} {content.people.length === 1 ? 'person' : 'people'} for "{resolvedQ}"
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

	{#if !resolvedQ && content.trending.length > 0}
		{@const allActors = uniqueActors(content.trending, extraActors)}
		{@const baseActorIds = new Set(content.trending.map((p) => p.id))}
		<section class="trending">
			<h2 class="trending-label">{pm ? p('alt:Trending this week') : 'Popular & trending'}</h2>
			<ul class="trend-grid">
				{#each allActors as person (person.id)}
					<li>
						<a href="/person/tmdb:{person.id}?back={encodeURIComponent(here)}">
							<div class="trend-photo">
								<img src={person.photo} alt="" loading="lazy" />
							</div>
							<span class="trend-name" data-no-translate>{person.name}</span>
							{#if person.knownFor}
								<span class="trend-known faint">{person.knownFor}</span>
							{/if}
						</a>
					</li>
				{/each}
			</ul>
			{#if actorFailed}
				<button type="button" class="btn more" onclick={() => void moreActors(baseActorIds)}>
					Couldn't load more. Try again
				</button>
			{:else if !actorEnded}
				<div class="scroll-sentinel" use:onReachBottom={actorLoading ? null : () => { void moreActors(baseActorIds); }}>
					<span class="faint small">{actorLoading ? (pm ? pRandom() : 'Finding more actors…') : ''}</span>
				</div>
			{/if}
		</section>
	{/if}
{/snippet}

{#snippet card(result: BrowseResult)}
	{@const film = result.source === 'manga' ? null : result}
	{@const manga = result.source === 'manga' ? result : null}
	{@const mine = film ? have(film) : manga ? haveManga(manga) : false}
	<BrowseCard href={link(result)} title={result.title} poster={film ? posterOf(film) : result.posterUrl}
		fallback={result.source === 'manga' ? result.fallback : undefined} year={result.year} kind={result.kind}
		{mine} overview={result.overview} oncontextmenu={(e) => onCardContext(e, result)}
		subtitle={`${result.year ?? '—'} · ${result.kind}${result.externalRating ? ` · ${result.externalRating.toFixed(1)}` : ''}`}>
		{#snippet actions()}
			{#if mine}<span class="tick" title="In your library">&check;</span>{/if}
			<MoreButton onopen={(e) => onCardContext(e, result)} top={mine ? 36 : 6} />
			{#if film && mine}
				<button type="button" class="hover-remove" title="Remove from library" onclick={(e) => { e.preventDefault(); e.stopPropagation(); remove(film); }}>&times;</button>
			{:else if film && adding[keyOf(film)]}
				<span class="hover-actions">
					<button type="button" disabled>Adding…</button>
				</span>
			{:else if film}
				<span class="hover-actions">
					<button type="button" title="Add as completed" onclick={(e) => { e.stopPropagation(); add(film, 'completed'); }}>+ Add</button>
					<button type="button" title="Add to watchlist" onclick={(e) => { e.stopPropagation(); add(film, 'planned'); }}>♡ Watchlist</button>
				</span>
			{:else if manga && mangaAdded[manga.key]}
				<button type="button" class="hover-remove" title="Remove from library" onclick={(e) => { e.preventDefault(); e.stopPropagation(); void removeManga(manga); }}>&times;</button>
			{:else if manga && !mine}
				<span class="hover-actions">
					<button type="button" title="Add as reading" onclick={(e) => { e.stopPropagation(); void addManga(manga, 'watching'); }}>+ Add</button>
					<button type="button" title="Add to Want to read" onclick={(e) => { e.stopPropagation(); void addManga(manga, 'planned'); }}>♡ Want to read</button>
				</span>
			{/if}
		{/snippet}
		{#snippet footer()}
		{#if film && adding[keyOf(film)]}
			<span class="added">Adding…</span>
		{:else if film && mine && justAdded[keyOf(film)]}
			<a class="added" href={entryLink(justAdded[keyOf(film)])}>{pm ? p('alt:Added →') : 'Added →'}</a>
		{:else if mine}
			<span class="added">{pm ? p('In your library') : 'In your library'}</span>
		{/if}
		{/snippet}
	</BrowseCard>
{/snippet}

{#snippet grid(results: BrowseResult[])}
	<ul class="grid">
		{#each onceEach(results) as result (result.key)}
			{@render card(result)}
		{/each}
	</ul>
{/snippet}

{#snippet paginatedGrid(shelf: BrowseShelf)}
	<section class="shelf">
		{#if shelf.label}<h2>{pm ? p(shelf.label) : shelf.label}</h2>{/if}
		{@render grid(shelfResults(shelf))}
		{#if ended[shelf.key]}
			<p class="faint end">{shelf.key === 'comics' || shelf.key.startsWith('addon~') ? "That's the whole list." : "That's everything TMDB has here."}</p>
		{:else if failed[shelf.key]}
			<button type="button" class="btn more" onclick={() => more(shelf)}>
				Couldn't load more. Try again
			</button>
		{:else if shelf.next !== false}
			<div class="scroll-sentinel" use:onReachBottom={loading[shelf.key] ? null : () => { void more(shelf); }}>
				<span class="faint small">{loading[shelf.key] ? (pm ? pRandom() : 'Finding more…') : ''}</span>
			</div>
		{/if}
	</section>
{/snippet}

{#snippet browseTitles(content: Extract<Awaited<PageData['content']>, { kind: 'titles' }>)}
	{@const activeShelf = content.shelves[0]}
	{@const coreShelves = content.shelves.filter((s) => !s.key.startsWith('addon~'))}
	{@const mixedShelves = !data.cat && coreShelves.length > 1 ? coreShelves : null}
	{#if resolvedQ}
		{@const found = onceEach([...content.results, ...rarerManga])}
		{#if found.length}
			<p class="results-meta faint small tabular">{found.length} {found.length === 1 ? 'result' : 'results'} for "{resolvedQ}"</p>
			{@render grid(found)}
		{:else}
			<p class="empty muted">{mangaLooking ? 'Searching…' : `Nothing found for "${resolvedQ}".`}</p>
		{/if}
		{#if content.results.length > 0 && content.results.length <= 6 && (content.results[0]?.source === 'tmdb' || content.results[0]?.source === 'anilist')}
			{@const top = content.results[0]}
			<MoreLikeThis source={top.source} sourceId={top.sourceId} title={top.title} heading={`More like ${top.title}`} />
		{/if}
	{:else if mixedShelves}
		{@const withManga = mixedShelves.some((s) => s.key === 'manga')}
		{@const anyLoading = mixedShelves.some((s) => loading[s.key])}
		{@const allEnded = mixedShelves.every((s) => ended[s.key] || ('next' in s && s.next === false))}
		{@const allFailed = !anyLoading && mixedShelves.some((s) => failed[s.key]) && mixedShelves.every((s) => failed[s.key] || ended[s.key] || ('next' in s && s.next === false))}
		<section class="shelf">
			<h2>
				{data.mode === 'popular'
					? withManga ? 'Popular across Films, TV, Anime & Manga' : 'Popular across Films, TV & Anime'
					: withManga ? 'Trending across Films, TV, Anime & Manga' : 'Trending across Films, TV & Anime'}
			</h2>
			{@render grid(interleaveShelves(mixedShelves))}
			{#if allEnded}
				<p class="faint end">That's everything here.</p>
			{:else if allFailed}
				<button type="button" class="btn more" onclick={() => moreAll(mixedShelves)}>
					Couldn't load more. Try again
				</button>
			{:else}
				<div class="scroll-sentinel" use:onReachBottom={anyLoading ? null : () => { void moreAll(mixedShelves); }}>
					<span class="faint small">{anyLoading ? (pm ? pRandom() : 'Finding more…') : ''}</span>
				</div>
			{/if}
		</section>
	{:else if !activeShelf}
		<p class="empty muted">Nothing to show. Check your connection, or search for a title.</p>
	{:else}
		{@render paginatedGrid(activeShelf)}
	{/if}
{/snippet}

{#if contentFailed}
	<p class="empty muted" role="status">Couldn't load Browse.</p>
{:else if !resolvedContent}
	<div class="grid browse-skeleton-grid" aria-label="Loading Browse">
		{#each Array(18) as _, i (i)}
			<div class="skel-card" aria-hidden="true">
				<div class="skel-poster"></div>
				<div class="skel-line"></div>
				<div class="skel-line short"></div>
			</div>
		{/each}
	</div>
{:else}
	{@const content = resolvedContent}
	<div class="content-wrap" class:content-refreshing={contentPending}>
	{#if contentPending}
		<!-- Takes no room of its own, so nothing under it moves when it comes and goes. -->
		<div class="refresh-line" role="status" aria-label={data.cat === 'actors' ? 'Loading people…' : 'Updating results…'}></div>
	{/if}
	{#if content?.kind === 'people'}
		{@render browsePeople(content)}
	{:else if content?.kind === 'titles'}
		{@render browseTitles(content)}
	{:else if content?.kind === 'comics'}
		{#if !content.shelf}
			<p class="empty muted">Couldn't load manga &amp; webtoons.</p>
			<button type="button" class="btn more" onclick={() => invalidateAll()}>Try again</button>
		{:else if !content.shelf.results.length && !content.shelf.next}
			<p class="empty muted">
				{resolvedQ ? `Nothing found for "${resolvedQ}".` : 'No matching titles.'}
				{#if resolvedQ && !data.adult}
					<span class="adult-hint"> If this is an 18+ title, enable <strong>Allow 18+</strong> in <a href="/settings/personalization">Settings → Personalization</a>.</span>
				{/if}
			</p>
		{:else}
			{@render paginatedGrid(content.shelf)}
		{/if}
	{/if}
	</div>
{/if}

{/snippet}

</BrowseLayout>

{#if showBackToTop}
	<button type="button" class="back-to-top" onclick={scrollToTop}>↑ Back to top</button>
{/if}

{#if ctxMenu}<ContextMenu at={ctxMenu.at} items={ctxMenu.items} close={() => (ctxMenu = null)} />{/if}

<style>
	.content-wrap {
		position: relative;
	}
	.refresh-line {
		position: absolute;
		top: -22px;
		left: 0;
		right: 0;
		height: 2px;
		overflow: hidden;
		pointer-events: none;
		/* (A quick answer never shows it at all.) */
		animation: refresh-show 0s 0.25s backwards;
	}
	.refresh-line::before {
		content: '';
		display: block;
		width: 30%;
		height: 100%;
		background: var(--accent);
		animation: refresh-slide 1.1s ease-in-out infinite;
	}
	@keyframes refresh-show {
		from { visibility: hidden; }
	}
	@keyframes refresh-slide {
		from { transform: translateX(-100%); }
		to { transform: translateX(340%); }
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


	.browse-toolbar select {
		width: auto;
		min-width: 130px;
		max-width: 220px;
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


	@media (max-width: 560px) {
		.browse-toolbar select {
			flex: 1;
			min-width: 0;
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



	:global(.card .added) {
		position: relative;
		z-index: 2;
	}


	:global(.hover-actions) {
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

	:global(.browse-layout .card:hover .hover-actions) {
		opacity: 1;
	}

	:global(.hover-actions) button {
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

	:global(.hover-actions) button:hover {
		background: var(--accent);
		color: var(--accent-ink);
	}

	:global(.hover-remove) {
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

	:global(.browse-layout .card:hover .hover-remove) { opacity: 1; }
	:global(.hover-remove):hover { background: var(--danger, #c33); }

	.fallback {
		font-size: 1.8rem;
		opacity: 0.4;
	}


	:global(.tick) {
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
		margin: 16px 0 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
		gap: 24px 20px;
	}

	.trend-grid a {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		text-align: left;
		border-radius: var(--radius-sm);
		padding: 0;
	}

	.trend-grid a:hover .trend-photo {
		border-color: var(--ink-faint);
	}

	.trend-grid a:hover .trend-name {
		color: var(--accent);
	}

	.trend-photo {
		width: 100%;
		aspect-ratio: 3 / 4;
		border-radius: var(--radius-sm);
		overflow: hidden;
		border: 1px solid var(--rule);
		background: var(--surface);
		transition: border-color 0.14s;
	}

	.trend-photo img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: center top;
		display: block;
	}

	.trend-name {
		font-weight: 600;
		font-size: 0.94rem;
		line-height: 1.25;
		transition: color 0.14s;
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

	.browse-filter-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
		margin-top: 2px;
	}
	.browse-filter-hint {
		font-size: 0.7rem;
		color: var(--ink-faint);
	}
	.tri-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}
	.tag-search-input {
		width: 100%;
		padding: 6px 10px;
		margin-bottom: 6px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--rule);
		background: var(--sunk);
		color: var(--ink);
		font-size: 0.82rem;
	}
	.tag-search-input:focus {
		outline: none;
		border-color: var(--accent);
	}
	.content-refreshing {
		opacity: 0.65;
		transition: opacity 0.14s ease;
	}
	.tri-chips.tags-box {
		/* No inner scrollbar — scrolls smoothly with the single filter panel. */
	}
	.tags-more-btn {
		margin-top: 6px;
		padding: 5px 10px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--rule);
		background: transparent;
		color: var(--ink-soft);
		font-size: 0.78rem;
		font-weight: 500;
		cursor: pointer;
	}
	.tags-more-btn:hover {
		border-color: var(--accent);
		color: var(--ink);
	}
	.tri-chip {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 3px 9px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: var(--sunk);
		color: var(--ink-soft);
		font: inherit;
		font-size: 0.75rem;
		cursor: pointer;
		transition: border-color 0.12s, background 0.12s, color 0.12s;
	}
	.tri-chip:hover {
		border-color: var(--rule-firm);
		color: var(--ink);
	}
	.tri-chip.inc {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 18%, var(--surface));
		color: var(--ink);
		font-weight: 600;
	}
	.tri-chip.exc {
		border-color: color-mix(in srgb, #e5484d 75%, var(--rule));
		background: color-mix(in srgb, #e5484d 16%, var(--surface));
		color: #f38b8f;
		text-decoration: line-through;
	}
	.tri-mark {
		font-weight: 700;
		font-size: 0.7rem;
		text-decoration: none;
		display: inline-block;
	}
	.browse-skeleton-grid {
		margin-top: 12px;
	}
	.skel-card {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.skel-poster {
		aspect-ratio: 2 / 3;
		border-radius: var(--radius-md, 10px);
		background: linear-gradient(110deg, color-mix(in srgb, var(--surface) 90%, transparent) 8%, color-mix(in srgb, var(--ink) 8%, var(--surface)) 18%, color-mix(in srgb, var(--surface) 90%, transparent) 33%);
		background-size: 200% 100%;
		animation: skel-shimmer 1.3s ease-in-out infinite;
	}
	.skel-line {
		height: 12px;
		width: 82%;
		border-radius: 6px;
		background: color-mix(in srgb, var(--ink) 8%, var(--surface));
	}
	.skel-line.short {
		width: 52%;
		height: 10px;
	}
	.adult-hint {
		display: block;
		margin-top: 6px;
		font-size: 0.86rem;
		color: var(--ink-faint);
	}
	.adult-hint a {
		color: var(--accent);
	}
	@keyframes skel-shimmer {
		to { background-position-x: -200%; }
	}
</style>
