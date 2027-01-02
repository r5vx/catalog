<script module lang="ts">
	import type { SearchResult } from '$lib/server/metadata/types';
	import type { MangaBrowseCard } from '$lib/manga';
	import { SearchBox } from '$lib/searchBox.svelte';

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
	import Icon from '$lib/Icon.svelte';
	import BackToTop from '$lib/BackToTop.svelte';
	import CardRemove from '$lib/CardRemove.svelte';
	import InLibraryTick from '$lib/InLibraryTick.svelte';
	import { tick, untrack } from 'svelte';
	import { initialsOf, letterColor } from '$lib/avatarColor';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { mangaGenres, mangaSorts, mangaStatuses, mangaTagName, mangaTags, mangaTitleKey } from '$lib/manga';
	import { ANIME_GENRES, ANIME_TAGS, MOVIE_GENRES, TV_GENRES } from '$lib/browseTaxonomy';
	import { BROWSE_TABS, BROWSE_SECTIONS, browseSectionName } from '$lib/browseSections';
	import { addManga as saveManga, addTitle, removeManga, removeTitle, saveAndShow } from '$lib/save.svelte';
	import { mixShelfPools } from '$lib/browseMix';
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
	import { navigating, page } from '$app/state';
	import BackBar from '$lib/BackBar.svelte';
	import RandomPick from '$lib/RandomPick.svelte';
	import { p, pRandom } from '$lib/altText';
	import { ownedId } from '$lib/titleKey';
	import { sendProblemReport } from '$lib/problemReport';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const pm = $derived(page.data.altMode);

	const tabsShown = $derived(BROWSE_TABS.filter((tab) => !tab.value || !(data.notShown as string[]).includes(tab.value)));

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

	/** Filters live in the URL, so a search you liked is a link you can keep. */
	function paramUrl(key: string, value: string) {
		const params = new URLSearchParams(window.location.search);
		// Every tab has its own genres/tags: leaving one doesn't carry its tokens into the next.
		if (key === 'cat' && value !== data.cat)
			for (const filter of ['mode', 'from', 'to', 'year', 'sort', 'genre', 'genres', 'xgenres', 'tags', 'xtags', 'kind', 'status', 'page']) params.delete(filter);
		if (key !== 'cat' && data.cat === 'comics') params.delete('page');
		if (value) params.set(key, value);
		else params.delete(key);
		return `/browse?${params.toString()}`;
	}

	function setParam(key: string, value: string, replaceState = false) {
		goto(paramUrl(key, value), { keepFocus: true, noScroll: true, replaceState });
	}

	function preloadComics() {
		if (!data.hideManga && data.cat !== 'comics' && !data.q) void preloadData(paramUrl('cat', 'comics')).catch(() => {});
	}

	/** Hide a Browse section (or bring chosen ones back) from its right-click menu. */
	async function setHiddenBrowse(next: string[]) {
		ctxMenu = null;
		const hidden = [...new Set(next)];
		const left = data.cat && hidden.includes(data.cat);
		if (await saveAndShow('/api/tabs', { hiddenBrowse: hidden })) {
			if (left) await goto(paramUrl('cat', ''), { replaceState: true });
		} else await invalidateAll();
	}
	function hideBrowseTab(value: string) {
		void setHiddenBrowse([...(data.hiddenBrowse ?? []), value]);
	}
	function showBrowseTab(value: string) {
		void setHiddenBrowse((data.hiddenBrowse ?? []).filter((key) => key !== value));
	}
	function browseTabsMenu(event: MouseEvent, tab: string | null) {
		const hidden = data.hiddenBrowse ?? [];
		const items: MenuItem[] = [];
		const quoted = (name: string) => `“${name}”`;
		if (tab && tab !== '') items.push({ label: `Hide ${quoted(browseSectionName(tab))}`, run: () => hideBrowseTab(tab) });
		const restorable = BROWSE_SECTIONS.filter((key) => hidden.includes(key) && !(key === 'comics' && data.hideManga) && !(key === 'anime' && data.hideAnime));
		if (restorable.length) {
			if (items.length) items.push('-');
			for (const key of restorable) items.push({ label: `Show ${quoted(browseSectionName(key))}`, run: () => showBrowseTab(key) });
		}
		items.push('-', { label: 'Browse sections settings', run: () => void goto('/settings/personalization') });
		ctxMenu = { at: menuAt(event, items.length), items };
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

	const box = new SearchBox(() => data.q, (words, carriesOn) => setParam('q', words, carriesOn));

	/* ------------------------------------------------- what you already have */

	const owned = $derived(data.owned as Record<string, number>);
	const posters = $derived((data.posters ?? {}) as Record<number, string>);
	const keyOf = (result: SearchResult) => `${result.source}:${result.sourceId}`;

	/** Added during this visit — the page doesn't reload, so it tracks its own. */
	let justAdded = $state<Record<string, number>>({});
	/** Clicked but still waiting for the server (adding fetches its details): the card says so at once. */
	let adding = $state<Record<string, boolean>>({});
	let justRemoved = $state<Set<number>>(new Set());
	let extraActors = $state<{ id: number; name: string; photo: string; knownFor: string }[]>([]);
	let actorPage = $state(0);
	let actorLoading = $state(false);
	let actorEnded = $state(false);
	let actorFailed = $state(false);
	/** Bumped whenever the view resets, so an answer for the previous filters is thrown away. */
	let actorGen = 0;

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
		actorGen++;
		extraActors = [];
		actorPage = data.cat === 'actors' && !data.q && (data.actorRole || data.actorSort === 'popular' || data.actorLang) ? 1 : 0;
		actorEnded = false;
		actorFailed = false;
		actorLoading = false;
	});

	async function moreActors(existingIds: Set<number>) {
		if (actorLoading || actorEnded) return;
		const gen = actorGen;
		actorLoading = true;
		actorFailed = false;
		const next = actorPage + 1;
		try {
			const roleParam = data.actorRole ? `&role=${encodeURIComponent(data.actorRole)}` : '';
			const sortParam = data.actorSort === 'popular' ? '&sort=popular' : '';
			const langParam = data.actorLang ? `&lang=${encodeURIComponent(data.actorLang)}` : '';
			const res = await fetch(`/api/browse?cat=actors&page=${next}${roleParam}${sortParam}${langParam}`);
			if (gen !== actorGen) return;
			if (!res.ok) {
				actorFailed = true;
				return;
			}
			const body = (await res.json()) as { people?: { id: number; name: string; photo: string; knownFor: string }[]; next?: boolean };
			if (gen !== actorGen) return;
			const seen = new Set([...existingIds, ...extraActors.map((p) => p.id)]);
			const fresh = (body.people ?? []).filter((p) => !seen.has(p.id));
			if (fresh.length) extraActors = [...extraActors, ...fresh];
			actorPage = next;
			if (!body.next || fresh.length === 0) actorEnded = true;
		} catch {
			if (gen === actorGen) actorFailed = true;
		} finally {
			if (gen === actorGen) actorLoading = false;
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
		const id = justAdded[k] ?? ownedId(owned, result);
		return id === undefined || justRemoved.has(id) ? null : id;
	}

	async function remove(result: SearchResult) {
		const id = entryIdOf(result);
		if (!id) return;
		const back = () => (justRemoved = new Set([...justRemoved].filter((one) => one !== id)));
		if (await removeTitle(id, result.title, back)) justRemoved = new Set([...justRemoved, id]);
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
		if (await saveManga({ ...mangaOf(result), cover: result.posterUrl }, status)) mangaAdded = { ...mangaAdded, [result.key]: true };
	}

	async function takeOutManga(result: MangaBrowseCard) {
		const { title } = mangaOf(result);
		if (await removeManga(title, undefined, () => (mangaAdded = { ...mangaAdded, [result.key]: true }))) mangaAdded = { ...mangaAdded, [result.key]: false };
	}

	let ctxMenu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	function showCardMenu(event: MouseEvent, items: MenuItem[]) {
		ctxMenu = { at: menuAt(event, items.length), items };
	}

	function onCardContext(event: MouseEvent, result: BrowseResult) {
		const spot = { x: event.clientX, y: event.clientY };
		if (result.source === 'manga') {
			showCardMenu(event, [
				{ label: 'Start reading', run: () => void goto(withBack(result.href + (result.href.includes('?') ? '&' : '?') + 'read=1', here)) },
				{ label: 'View details', run: () => void goto(link(result)) },
				...addToListItem({ key: mangaListKeyFrom(result.href) ?? '', title: result.title, year: result.year, type: 'manga', poster: result.posterUrl }, spot),
				'-',
				...(haveManga(result)
					? [{ label: 'Remove from library', danger: true, run: () => void takeOutManga(result) }]
					: [
						{ label: 'Add as completed', run: () => void addManga(result, 'completed') },
						{ label: 'Add as reading', run: () => void addManga(result, 'watching') },
						{ label: 'Add to Want to read', run: () => void addManga(result, 'planned') }
					])
			]);
			return;
		}
		const id = entryIdOf(result);
		const label = (text: string) => pm ? p(text) : text;
		const items: MenuItem[] = [];
		if (!result.unreleased) items.push({ label: label('Watch'), run: () => {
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
			{ label: label('Add as completed'), run: () => void add(result, 'completed') },
			{ label: label('Add as watching'), run: () => void add(result, 'watching') },
			{ label: label('Add to Want to watch'), run: () => void add(result, 'planned') }
		);
		showCardMenu(event, items);
	}

	const comics = $derived(data.comics);
	const options = (label: string, entries: [string, string][]) => [{ value: '', label }, ...entries.map(([value, label]) => ({ value, label }))];
	const COMIC_SORTS = options('Trending', Object.entries(mangaSorts).filter(([value]) => value !== 'trending'));
	const COMIC_SEARCH_SORTS = options('Best match', Object.entries(mangaSorts));
	const COMIC_TYPES = options('All types', [['JP', 'Manga'], ['KR', 'Manhwa'], ['CN', 'Manhua'], ['webtoon', 'Webtoon']]);
	const COMIC_STATUSES = options('All statuses', Object.entries(mangaStatuses));

	/** The filter vocabulary belongs to the open tab. */
	const filterKind = $derived(data.cat === 'anime' ? 'anime' : data.cat === 'comics' ? 'comics' : data.cat === 'tv' ? 'tv' : 'movies');
	const genreChoices = $derived(
		filterKind === 'anime' ? ANIME_GENRES
			: filterKind === 'tv' ? TV_GENRES
				: filterKind === 'comics' ? mangaGenres.map((g) => ({ value: g, label: g }))
					: MOVIE_GENRES
	);
	const tagChoices = $derived.by(() => {
		if (filterKind === 'anime') {
			const known = new Set([...(data.tags ?? []), ...(data.excludeTags ?? [])]);
			return [...ANIME_TAGS, ...[...known].filter((t) => !ANIME_TAGS.some((one) => one.value === t)).map((t) => ({ value: t, label: t }))];
		}
		if (filterKind === 'comics') {
			return [...new Set([...(comics?.tags ?? []), ...(comics?.excludeTags ?? []), ...mangaTags])].map((t) => ({ value: t, label: mangaTagName(t) }));
		}
		return [];
	});

	// Tri-state toggle: neutral -> include -> exclude -> neutral
	function cycleChip(value: string, incParam: string, excParam: string, incList: string[], excList: string[]) {
		const isInc = incList.includes(value);
		const isExc = excList.includes(value);
		let nextInc = incList.filter((v) => v !== value);
		let nextExc = excList.filter((v) => v !== value);
		if (!isInc && !isExc) nextInc = [...nextInc, value];
		else if (isInc) nextExc = [...nextExc, value];
		setParams(incParam === 'genres'
			? { genre: '', [incParam]: nextInc.join(','), [excParam]: nextExc.join(',') }
			: { [incParam]: nextInc.join(','), [excParam]: nextExc.join(',') });
	}

	const comicIncludeGenres = $derived(comics ? [...new Set([...(comics.genre ? [comics.genre] : []), ...comics.genres])] : []);
	const comicExcludeGenres = $derived(comics?.excludeGenres ?? []);
	const mediaIncludeGenres = $derived([...new Set([...(data.genre ? [String(data.genre)] : []), ...(data.genres ?? []).map(String)])]);
	const mediaExcludeGenres = $derived((data.excludeGenres ?? []).map(String));
	const activeIncludeGenres = $derived(filterKind === 'comics' ? comicIncludeGenres : filterKind === 'anime' ? (data.animeGenres ?? []) : mediaIncludeGenres);
	const activeExcludeGenres = $derived(filterKind === 'comics' ? comicExcludeGenres : filterKind === 'anime' ? (data.animeExcludeGenres ?? []) : mediaExcludeGenres);
	const activeIncludeTags = $derived(filterKind === 'comics' ? (comics?.tags ?? []) : filterKind === 'anime' ? (data.tags ?? []) : []);
	const activeExcludeTags = $derived(filterKind === 'comics' ? (comics?.excludeTags ?? []) : filterKind === 'anime' ? (data.excludeTags ?? []) : []);
	const EVERYTHING_CATEGORIES = ['movies', 'tv', 'anime', 'comics'] as const;
	type EverythingCategory = (typeof EVERYTHING_CATEGORIES)[number];
	/** Categories hidden from Everything (and their tabs) by the filter. */
	const hiddenCategories = $derived(
		data.cat === '' ? EVERYTHING_CATEGORIES.filter((key) => (data.notShown as string[]).includes(key)) : []
	);
	const categoryOptions = $derived(
		EVERYTHING_CATEGORIES.map((key) => ({
			key,
			label: BROWSE_TABS.find((tab) => tab.value === key)?.label ?? key,
			shown: !(data.notShown as string[]).includes(key)
		}))
	);
	async function toggleBrowseCategory(key: EverythingCategory) {
		const hidden = new Set(data.hiddenBrowse ?? []);
		const shown = !(data.notShown as string[]).includes(key);
		const patch: { hiddenBrowse: string[]; hideManga?: boolean; hideAnime?: boolean } = { hiddenBrowse: [...hidden] };
		if (shown) hidden.add(key);
		else {
			hidden.delete(key);
			// Hidden everywhere in Settings: showing it from here turns that off for it too.
			if (key === 'comics') patch.hideManga = false;
			if (key === 'anime') patch.hideAnime = false;
		}
		patch.hiddenBrowse = [...hidden];
		if (!(await saveAndShow('/api/tabs', patch))) await invalidateAll();
	}
	async function clearFilters() {
		if (data.cat === '' && hiddenCategories.length) {
			const nextHidden = (data.hiddenBrowse ?? []).filter((key) => !(EVERYTHING_CATEGORIES as readonly string[]).includes(key));
			const patch: { hiddenBrowse: string[]; hideManga?: boolean; hideAnime?: boolean } = { hiddenBrowse: nextHidden };
			if (data.hideManga) patch.hideManga = false;
			if (data.hideAnime) patch.hideAnime = false;
			await saveAndShow('/api/tabs', patch);
		}
		setParams(filterKind === 'comics'
			? { genre: '', genres: '', xgenres: '', tags: '', xtags: '', kind: '', status: '', from: '', to: '', year: '' }
			: { genre: '', genres: '', xgenres: '', tags: '', xtags: '', from: '', to: '' });
	}
	const filterCount = $derived(
		new Set([...activeIncludeGenres, ...activeExcludeGenres]).size +
		activeIncludeTags.length + activeExcludeTags.length +
		(data.yearFrom || data.yearTo ? 1 : 0) +
		(filterKind === 'comics' ? (comics?.kind ? 1 : 0) + (comics?.status ? 1 : 0) : 0) +
		hiddenCategories.length
	);
	let tagSearch = $state('');
	/** Every tag that fits the search (or all of them): Browse shows the whole list, not a first handful. */
	const visibleTags = $derived.by(() => {
		const q = tagSearch.trim().toLowerCase();
		if (!q) return tagChoices;
		return tagChoices.filter(({ value, label }) => {
			const lower = value.toLowerCase();
			if (lower.includes(q) || label.toLowerCase().includes(q)) return true;
			if (q === 'bl' && lower === "boys' love") return true;
			if (q === 'gl' && lower === 'yuri') return true;
			if ((q === 'yaoi' || q === 'shounen ai') && lower === "boys' love") return true;
			if ((q === 'shoujo ai') && lower === 'yuri') return true;
			return false;
		});
	});

	async function add(result: SearchResult, status: string) {
		const cardKey = keyOf(result);
		if (adding[cardKey]) return;
		adding[cardKey] = true;
		const id = await addTitle(result.source, result.sourceId, status);
		adding[cardKey] = false;
		if (id !== null) justAdded = { ...justAdded, [cardKey]: id };
	}

	type ResolvedContent = Awaited<typeof data.content>;
	let resolvedContent = $state.raw<ResolvedContent | null>(null);
	// (Seeded from the page's data; the effect below keeps it in step with a new category.)
	// svelte-ignore state_referenced_locally
	let resolvedCat = $state<string>(data.cat);
	/** The search the results on screen are for: while a new one is on its way, the old ones stay as they are. */
	let resolvedQ = $state(untrack(() => data.q));
	let contentPending = $state(true);
	let contentFailed = $state(false);
	/** A filter/tab click starts loading at once, before SvelteKit has the new URL's answer. */
	const navigationPending = $derived(navigating.to?.url.pathname === '/browse');
	const browseBusy = $derived(contentPending || navigationPending);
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
			(reason) => {
				if (cancelled) return;
				contentFailed = true;
				contentPending = false;
				sendProblemReport('Browse', {
					error: "Browse couldn't load",
					category: nextCat || 'all',
					query: nextQ.slice(0, 120),
					why: (reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason)).slice(0, 300),
					page: location.pathname + location.search
				});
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
		if (data.hideManga || resolvedCat || contentPending || q.length < 2 || untrack(() => mangaFound?.q) === q) return;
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
	const shelfView = $derived(JSON.stringify([data.q, data.cat, data.mode, data.sort, data.yearFrom, data.yearTo, data.genre, data.genres, data.excludeGenres, data.animeGenres, data.animeExcludeGenres, data.tags, data.excludeTags, data.adult, data.groupFilms, data.hideMode, data.hideWatched, comics]));

	/** Browse's 18+ switch (off unless turned on): ecchi and erotic anime in the shelves too. Search always finds them. */
	let savingAdult = $state(false);
	async function setAdult(on: boolean) {
		savingAdult = true;
		await saveAndShow('/api/browse-adult', { on });
		savingAdult = false;
	}

	/** An anime's films in its Specials tab (on unless turned off), or beside it in the anime shelves. */
	async function setGroupFilms(on: boolean) {
		savingAdult = true;
		await saveAndShow('/api/browse-films', { on });
		savingAdult = false;
	}

	/** Leave out what is in the library: only finished titles/read manga, or everything including Want to watch/read. */
	let savingSeen = $state(false);
	async function setHideMode(mode: 'off' | 'watched' | 'library') {
		savingSeen = true;
		await saveAndShow('/api/browse-watched', { mode });
		savingSeen = false;
	}
	const hideModeIndex = $derived(data.hideMode === 'library' ? 2 : data.hideMode === 'watched' ? 1 : 0);
	const hideModeLabel = $derived(data.hideMode === 'library' ? 'Hide everything in library' : data.hideMode === 'watched' ? 'Hide watched / read' : 'Show all');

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
		return mixShelfPools(
			shelves.map((shelf, i) => ({
				key: shelf.key,
				items: pools[i],
				active: !ended[shelf.key] && !('next' in shelf && shelf.next === false)
			}))
		);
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
				if (data.animeGenres?.length) params.set('genres', data.animeGenres.join(','));
				if (data.animeExcludeGenres?.length) params.set('xgenres', data.animeExcludeGenres.join(','));
				if (data.tags?.length) params.set('tags', data.tags.join(','));
				if (data.excludeTags?.length) params.set('xtags', data.excludeTags.join(','));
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
			// With Hide watched / read on, a whole batch can be hidden: fetch on until something shows.
			const rounds = data.hideMode !== 'off' ? 6 : 2;
			for (let round = 0; round < rounds && fresh.length === 0; round++) {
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
				} else if (fresh.length === 0 && next === true && data.hideMode !== 'off') {
					continue;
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
		} catch (error) {
			if (!request.signal.aborted && view === shelfView) {
				failed = { ...failed, [shelf.key]: true };
				sendProblemReport('Browse', {
					error: "Browse couldn't load more",
					category: shelf.key,
					pageNo: at[shelf.key] ?? shelf.page,
					why: (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 300),
					page: location.pathname + location.search
				});
			}
		} finally {
			if (pendingPages.get(shelf.key) === request) {
				pendingPages.delete(shelf.key);
				loading[shelf.key] = false;
			}
		}
	}

	/** Where "back" should return to, including whatever you searched for. */
	const here = $derived(`/browse${page.url.search}`);

	const link = (result: BrowseResult) => withBack(result.source === 'manga' ? result.href
		: `/title/${result.source}/${encodeURIComponent(result.sourceId)}`, here);
	const entryLink = (id: number) => `/entry/${id}?back=${encodeURIComponent(here)}`;

	beforeNavigate(({ to }) => {
		if (to?.url.searchParams.get('back') === here &&
			(to.route.id === '/title/[source]/[id]' || to.route.id === '/entry/[id]' || to.route.id === '/manga/[title]')) {
			returnToShelf = { href: here, scroll: window.scrollY, extra, at, shelfMode, ended, manga: mangaFound };
		} else if (to?.route.id !== '/browse') {
			returnToShelf = undefined;
		}
	});

	afterNavigate(async ({ from, to }) => {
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

<svelte:window onkeydown={box.slash} />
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
			placeholder={data.cat === 'comics' ? 'Search manga & webtoons…' : data.cat === 'actors' ? (pm ? p('alt:Search actors…') : "Search actors, directors, composers…") : (pm ? p('alt:Search for anything…') : 'Search for anything…')}
			bind:this={box.box}
			bind:value={box.text}
			oninput={box.typed}
			onkeydown={box.key}
			aria-label={data.cat === 'comics' ? 'Search manga & webtoons' : data.cat === 'actors' ? "Search actors" : "Search every title"}
		/>
		{#if !box.text}
			<kbd class="search-kbd" aria-hidden="true">/</kbd>
		{/if}
	{/snippet}
	{#snippet toolbar()}

<nav class="tabs" oncontextmenu={(event) => { event.preventDefault(); browseTabsMenu(event, null); }}>
	<div class="cat-tabs">
		{#each tabsShown as tab (tab.value)}
			<button
				type="button"
				class="cat-tab"
				class:active={data.cat === tab.value}
				aria-pressed={data.cat === tab.value}
				oncontextmenu={(event) => { if (tab.value) { event.preventDefault(); event.stopPropagation(); browseTabsMenu(event, tab.value); } }}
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

		<BrowseFilter count={filterCount} clear={clearFilters}>
					{#if data.cat === ''}
						<section class="filter-section filter-categories">
							<div class="browse-filter-head">
								<span class="browse-filter-label">Categories</span>
								<span class="browse-filter-hint">Shown in Everything</span>
							</div>
							<div class="category-toggles" role="group" aria-label="Categories shown in Everything">
								{#each categoryOptions as option (option.key)}
									<button
										type="button"
										class="category-toggle"
										class:off={!option.shown}
										aria-pressed={option.shown}
										onclick={() => void toggleBrowseCategory(option.key)}
									>
										<span class="cat-check" aria-hidden="true">{#if option.shown}<Icon name="check" size={13} />{/if}</span>
										{option.label}
									</button>
								{/each}
							</div>
						</section>
					{/if}

					<p class="browse-filter-help">Click a genre or tag once to include it, again to exclude it.</p>

					<section class="filter-section">
						<div class="browse-filter-head">
							<span class="browse-filter-label">Genres</span>
						</div>
						<div class="tri-chips" role="group" aria-label="Include or exclude genres">
							{#each genreChoices as g (g.value)}
								{@const isInc = activeIncludeGenres.includes(g.value)}
								{@const isExc = activeExcludeGenres.includes(g.value)}
								<button type="button" class="tri-chip" class:inc={isInc} class:exc={isExc}
									aria-label={isInc ? `Including ${g.label} (click to exclude)` : isExc ? `Excluding ${g.label} (click to clear)` : `Include ${g.label}`}
									onclick={() => cycleChip(g.value, 'genres', 'xgenres', activeIncludeGenres, activeExcludeGenres)}>
									{#if isInc}<span class="tri-mark"><Icon name="plus" size="1em" /></span>{:else if isExc}<span class="tri-mark"><Icon name="x" size="1em" /></span>{/if}{g.label}
								</button>
							{/each}
						</div>
					</section>

					{#if tagChoices.length}
						<section class="filter-section">
							<div class="browse-filter-head">
								<span class="browse-filter-label">Tags</span>
							</div>
							<input
								type="search"
								class="tag-search-input"
								placeholder="Search tags (e.g. Isekai, BL, Yuri, Villainess)."
								bind:value={tagSearch}
								aria-label="Filter tags"
							/>
							<div class="tri-chips tags-box" role="group" aria-label="Include or exclude tags">
								{#each visibleTags as t (t.value)}
									{@const isInc = activeIncludeTags.includes(t.value)}
									{@const isExc = activeExcludeTags.includes(t.value)}
									<button type="button" class="tri-chip" class:inc={isInc} class:exc={isExc}
										aria-label={isInc ? `Including ${t.label} (click to exclude)` : isExc ? `Excluding ${t.label} (click to clear)` : `Include ${t.label}`}
										onclick={() => cycleChip(t.value, 'tags', 'xtags', activeIncludeTags, activeExcludeTags)}>
										{#if isInc}<span class="tri-mark"><Icon name="plus" size="1em" /></span>{:else if isExc}<span class="tri-mark"><Icon name="x" size="1em" /></span>{/if}{t.label}
									</button>
								{/each}
								{#if !visibleTags.length}<span class="tags-empty">No tags match.</span>{/if}
							</div>
						</section>
					{/if}

					<section class="filter-section">
						<div class="browse-filter-head">
							<span class="browse-filter-label">Year range</span>
						</div>
						<div class="browse-year-row">
							<input type="number" min="1900" max="2030" placeholder="From" aria-label="From year" bind:value={yearFromInput} onchange={applyYears} />
							<span class="browse-year-dash">to</span>
							<input type="number" min="1900" max="2030" placeholder="To" aria-label="To year" bind:value={yearToInput} onchange={applyYears} />
						</div>
					</section>

					{#if comics}
						<section class="filter-section">
							<div class="browse-filter-head">
								<span class="browse-filter-label">Type</span>
							</div>
							<SelectMenu ariaLabel="Type" fullWidth={true} value={comics.kind} options={COMIC_TYPES} onchange={v => setParam('kind', v)} />
							<div class="browse-filter-head filter-head-gap">
								<span class="browse-filter-label">Status</span>
							</div>
							<SelectMenu ariaLabel="Status" fullWidth={true} value={comics.status} options={COMIC_STATUSES} onchange={v => setParam('status', v)} />
						</section>
					{/if}

					<section class="filter-section filter-checks">
						{#if data.allowAdultFilter}
							<label class="browse-adult">
								<input type="checkbox" checked={data.adult} disabled={savingAdult} onchange={(e) => setAdult(e.currentTarget.checked)} />
								<span>Show 18+</span>
							</label>
						{/if}
						{#if !comics}
							<label class="browse-adult">
								<input type="checkbox" checked={data.groupFilms} disabled={savingAdult} onchange={(e) => setGroupFilms(e.currentTarget.checked)} />
								<span>Hide franchise anime movies</span>
							</label>
						{/if}
					</section>

					<section class="browse-library-hide filter-section">
						<div class="browse-filter-head">
							<span class="browse-filter-label">In your library</span>
							<span class="library-mode" class:on={data.hideMode !== 'off'}>{hideModeLabel}</span>
						</div>
						<input
							type="range"
							min="0"
							max="2"
							step="1"
							value={hideModeIndex}
							disabled={savingSeen}
							aria-label="In your library"
							aria-valuetext={hideModeLabel}
							style="--stop: {hideModeIndex}"
							onchange={(e) => setHideMode(Number(e.currentTarget.value) === 2 ? 'library' : Number(e.currentTarget.value) === 1 ? 'watched' : 'off')}
						/>
						<div class="browse-library-ticks" aria-hidden="true">
							<span class:on={data.hideMode === 'off'}>Show all</span>
							<span class:on={data.hideMode === 'watched'}>Hide watched / read</span>
							<span class:on={data.hideMode === 'library'}>Hide everything in library</span>
						</div>
					</section>
		</BrowseFilter>
		{/if}

		{#if comics || data.tmdbEnabled}
			<RandomPick cat={data.cat} genre={activeIncludeGenres[0] ?? ''} genres={genreChoices} />
		{/if}
	</div>
{/if}

{/snippet}

{#snippet children()}
{#if !data.tmdbEnabled && data.cat !== 'comics'}
	<p class="msg" role="status">
		Without a TMDB key this only finds anime. <a href="/settings/services">Add one</a> to find movies and shows too.
	</p>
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
							<span data-no-translate>{person.name}</span>
							{#if person.inLibrary}
								<span class="lib-chip">In library</span>
							{/if}
						</span>
						{#if person.subtitle || person.known}
							<span class="faint small tabular">{person.subtitle}{#if person.known}{person.subtitle ? ' · ' : ''}<span data-no-translate>{person.known}</span>{/if}</span>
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
								<span class="trend-known faint" data-no-translate>{person.knownFor}</span>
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
		fallback={result.source === 'manga' ? result.fallback : undefined}
		{mine} overview={result.overview} oncontextmenu={(e) => onCardContext(e, result)}
		subtitle={`${result.year ?? '—'} · ${result.kind}${result.externalRating ? ` · ${result.externalRating.toFixed(1)}` : ''}`}>
		{#snippet actions()}
			{#if mine}<InLibraryTick />{/if}
			<MoreButton onopen={(e) => onCardContext(e, result)} top={mine ? 36 : 6} />
			{#if film && mine}
				<CardRemove onremove={() => remove(film)} />
			{:else if film && adding[keyOf(film)]}
				<span class="hover-actions">
					<button type="button" disabled>Adding…</button>
				</span>
			{:else if film}
				<span class="hover-actions">
					<button type="button" title="Add as completed" onclick={(e) => { e.stopPropagation(); add(film, 'completed'); }}><Icon name="plus" size="1em" inline /> Add</button>
					<button type="button" title="Add to Want to watch" onclick={(e) => { e.stopPropagation(); add(film, 'planned'); }}><Icon name="heart" size="1em" inline /> Want to watch</button>
				</span>
			{:else if manga && mine}
				<CardRemove onremove={() => void takeOutManga(manga)} />
			{:else if manga}
				<span class="hover-actions">
					<button type="button" title="Add as reading" onclick={(e) => { e.stopPropagation(); void addManga(manga, 'watching'); }}><Icon name="plus" size="1em" inline /> Add</button>
					<button type="button" title="Add to Want to read" onclick={(e) => { e.stopPropagation(); void addManga(manga, 'planned'); }}><Icon name="heart" size="1em" inline /> Want to read</button>
				</span>
			{/if}
		{/snippet}
		{#snippet footer()}
		{#if film && adding[keyOf(film)]}
			<span class="added">Adding…</span>
		{:else if film && mine && justAdded[keyOf(film)]}
			<a class="added" href={entryLink(justAdded[keyOf(film)])}>{pm ? p('Added') : 'Added'} <Icon name="arrow-right" size="1em" inline /></a>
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
				{#if hiddenCategories.length}
					{data.mode === 'popular' ? 'Popular now' : 'Trending now'}
				{:else if data.mode === 'popular'}
					{withManga ? 'Popular across Movies, TV, Anime & Manga' : 'Popular across Movies, TV & Anime'}
				{:else}
					{withManga ? 'Trending across Movies, TV, Anime & Manga' : 'Trending across Movies, TV & Anime'}
				{/if}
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
	<div class="content-wrap" class:content-refreshing={browseBusy}>
	{#if browseBusy}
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

<BackToTop />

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
		font-size: var(--text-md);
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

	.filter-section {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.filter-section + .filter-section,
	.browse-filter-help + .filter-section {
		border-top: 1px solid var(--rule);
		padding-top: 16px;
	}
	:global(.browse-filter-panel) .browse-filter-label {
		font-size: var(--text-xs);
		font-weight: 700;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--ink-soft);
		margin: 0;
	}
	.browse-filter-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
		margin: 0;
	}
	.browse-filter-hint {
		font-size: var(--text-xs);
		color: var(--ink-faint);
	}
	.browse-filter-help {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--ink-soft);
		line-height: 1.4;
	}
	.category-toggles {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
	}
	.category-toggle {
		display: flex;
		align-items: center;
		gap: 9px;
		min-width: 0;
		padding: 9px 12px;
		border: 1px solid var(--rule);
		border-radius: 10px;
		background: var(--sunk);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		text-align: start;
		cursor: pointer;
		transition: border-color 0.12s, background 0.12s, color 0.12s;
	}
	.category-toggle:hover {
		border-color: var(--rule-firm);
	}
	.category-toggle .cat-check {
		flex: none;
		width: 20px;
		height: 20px;
		border-radius: 6px;
		border: 1.5px solid var(--rule-firm);
		display: inline-grid;
		place-items: center;
		background: var(--surface);
		color: transparent;
	}
	.category-toggle:not(.off) {
		border-color: color-mix(in srgb, var(--accent) 55%, var(--rule));
		background: color-mix(in srgb, var(--accent) 10%, var(--surface));
	}
	.category-toggle:not(.off) .cat-check {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink, #141414);
	}
	.category-toggle.off {
		color: var(--ink-faint);
	}
	.category-toggle.off .cat-check {
		border-style: dashed;
	}
	.browse-year-row {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.browse-year-row input {
		box-sizing: border-box;
		flex: 1;
		min-width: 0;
		height: 38px;
		font-size: var(--text-sm);
		padding: 0 11px;
		border-radius: 10px;
		border: 1px solid var(--rule);
		background: var(--sunk);
		color: var(--ink);
	}
	.browse-year-row input:focus {
		outline: none;
		border-color: var(--accent);
	}
	.browse-year-dash {
		color: var(--ink-faint);
		font-size: var(--text-sm);
	}
	.filter-head-gap {
		margin-top: 4px;
	}
	.filter-checks {
		gap: 8px;
	}
	.browse-adult {
		display: flex;
		align-items: center;
		gap: 10px;
		margin: 0;
		padding: 9px 12px;
		border: 1px solid var(--rule);
		border-radius: 10px;
		background: var(--sunk);
		font-size: var(--text-sm);
		color: var(--ink);
		cursor: pointer;
	}
	.browse-adult input[type='checkbox'] {
		width: 17px;
		height: 17px;
		margin: 0;
		accent-color: var(--accent);
		cursor: pointer;
	}
	.browse-library-hide {
		gap: 10px;
	}
	.library-mode {
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--ink-faint);
		text-align: end;
	}
	.library-mode.on {
		color: var(--accent);
	}
	.browse-library-hide input[type='range'] {
		-webkit-appearance: none;
		appearance: none;
		width: 100%;
		height: 24px;
		margin: 0;
		background: transparent;
		cursor: pointer;
	}
	.browse-library-hide input[type='range']::-webkit-slider-runnable-track {
		height: 6px;
		border-radius: 999px;
		background: linear-gradient(
			to right,
			var(--accent) 0%,
			var(--accent) calc(var(--stop, 0) * 50%),
			var(--rule-firm) calc(var(--stop, 0) * 50%),
			var(--rule-firm) 100%
		);
	}
	.browse-library-hide input[type='range']::-webkit-slider-thumb {
		-webkit-appearance: none;
		appearance: none;
		width: 18px;
		height: 18px;
		margin-top: -6px;
		border-radius: 50%;
		background: var(--accent);
		border: 2px solid var(--surface);
		box-shadow: 0 1px 5px rgb(0 0 0 / 35%);
		cursor: pointer;
	}
	.browse-library-hide input[type='range']::-moz-range-track {
		height: 6px;
		border-radius: 999px;
		background: var(--rule-firm);
	}
	.browse-library-hide input[type='range']::-moz-range-progress {
		height: 6px;
		border-radius: 999px;
		background: var(--accent);
	}
	.browse-library-hide input[type='range']::-moz-range-thumb {
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: var(--accent);
		border: 2px solid var(--surface);
	}
	.browse-library-hide input[type='range']:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.browse-library-ticks {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
		font-size: var(--text-xs);
		color: var(--ink-faint);
		line-height: 1.3;
	}
	.browse-library-ticks span {
		text-align: center;
	}
	.browse-library-ticks span:first-child { text-align: start; }
	.browse-library-ticks span:last-child { text-align: end; }
	.browse-library-ticks .on {
		color: var(--ink);
		font-weight: 600;
	}


	.shelf .more {
		margin-top: 16px;
	}

	.end {
		font-size: var(--text-xs);
		margin: 16px 0 0;
	}

	.msg {
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius-sm);
		padding: 9px 13px;
		margin: 0 0 18px;
		font-size: var(--text-sm);
		background: var(--surface);
	}

	.msg a {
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

	:global(.browse-layout .card:hover .hover-actions),
	:global(.hover-actions):focus-within {
		opacity: 1;
	}

	/* A touch screen can't hover: they were pressed there without showing. The ⋯ menu has both. */
	@media (hover: none) {
		:global(.hover-actions) { display: none; }
	}

	:global(.hover-actions) button {
		flex: 1;
		padding: 5px 4px;
		border: none;
		border-radius: 4px;
		background: rgba(255, 255, 255, 0.18);
		color: #fff;
		font-size: var(--text-2xs);
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	:global(.hover-actions) button:hover {
		background: var(--accent);
		color: var(--accent-ink);
	}



.added {
		display: inline-block;
		margin-top: 8px;
		font-size: var(--text-xs);
		color: var(--good);
		font-weight: 600;
	}

	.empty {
		margin-top: 34px;
	}


	/* ---- Actors tab ---- */

	.actor-none {
		font-size: var(--text-md);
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
		font-size: var(--text-md);
	}

	.small {
		font-size: var(--text-xs);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.trending {
		margin-top: 32px;
	}

	.trending-label {
		font-family: var(--body);
		font-size: var(--text-2xs);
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

	/* Three to a row on a phone, like the posters on Home (it was one huge picture each). */
	@media (max-width: 560px) {
		.trend-grid {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 16px 10px;
		}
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
		font-size: var(--text-md);
		line-height: 1.25;
		transition: color 0.14s;
	}

	.trend-known {
		font-size: var(--text-2xs);
		line-height: 1.3;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}


	/* (A phone or tablet has no such key.) */
	@media (hover: none) {
		.search-kbd {
			display: none;
		}
	}

	.search-kbd {
		position: absolute;
		inset-inline-end: 12px;
		padding: 1px 6px;
		font-size: var(--text-2xs);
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
		font-size: var(--text-2xs);
		font-weight: 600;
		border-radius: 999px;
		background: var(--accent-bg);
		color: var(--accent);
		vertical-align: middle;
	}

	.scroll-sentinel {
		padding: 18px 0;
		text-align: center;
	}

	.tri-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.tag-search-input {
		box-sizing: border-box;
		width: 100%;
		height: 38px;
		padding: 0 12px;
		margin: 0;
		border-radius: 10px;
		border: 1px solid var(--rule);
		background: var(--sunk);
		color: var(--ink);
		font-size: var(--text-sm);
	}
	.tag-search-input:focus {
		outline: none;
		border-color: var(--accent);
	}
	.tag-search-input::placeholder {
		color: var(--ink-faint);
	}
	.content-refreshing {
		opacity: 0.65;
		transition: opacity 0.14s ease;
	}
	/* One scroll for the whole filter panel: the tags wrap naturally instead of scrolling in a
	   scrollbar of their own. (owner: two scrollbars in one menu looked bad.) */
	.tags-box {
		flex: none;
		align-content: flex-start;
		gap: 7px;
		padding: 0;
		border: 0;
		border-radius: 0;
		background: none;
	}
	.tags-empty {
		font-size: var(--text-sm);
		color: var(--ink-faint);
		padding: 4px 2px;
	}
	.tri-chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 30px;
		padding: 4px 11px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: var(--sunk);
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-sm);
		line-height: 1.25;
		cursor: pointer;
		transition: border-color 0.12s, background 0.12s, color 0.12s;
	}
	.tri-chip:hover {
		border-color: var(--rule-firm);
		color: var(--ink);
	}
	.tri-chip.inc {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 20%, var(--surface));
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
		display: inline-grid;
		place-items: center;
		width: 14px;
		height: 14px;
		font-weight: 700;
		font-size: var(--text-2xs);
		text-decoration: none;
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
		border-radius: var(--radius);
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
		font-size: var(--text-sm);
		color: var(--ink-faint);
	}
	.adult-hint a {
		color: var(--accent);
	}
	@keyframes skel-shimmer {
		to { background-position-x: -200%; }
	}
</style>
