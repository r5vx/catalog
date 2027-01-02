import { searchAll, withManga, browseShelves, hasTmdbKey, browseShowsAdult, browseGroupsFilms, peopleByRoleTmdb, searchPeopleTmdb, type BrowseMode, type BrowseFilters, type PersonRoleFilter } from '$lib/server/metadata';
import { searchPeople } from '$lib/server/db/people';
import { parseTitle } from '$lib/parseTitle';
import { watchRegion } from '$lib/server/metadata/providers';
import { addonShelves } from '$lib/server/sources/addons';
import { comicBrowsePage, comicFilters, firstMangaForEverything } from '$lib/server/comicsBrowse';
import { mangaMatches } from '$lib/server/mangaTitles';
import { readSettings } from '$lib/server/settings';
import { parseMediaFilters } from '$lib/server/browseFilters';
import { hiddenBrowseSections } from '$lib/browseSections';
import { browseHideMode, browseSeen, filterSeenManga, filterSeenMixed, filterSeenTitles, mangaIsSeen, titleIsSeen, type BrowseSeen } from '$lib/server/browseSeen';
import type { PageServerLoad } from './$types';

const CATEGORIES = ['movies', 'tv', 'anime'];

/**
 * At most `ms` for what Browse waits on, then `fallback`: the page loads either way. Several slow
 * answers one after another once kept Browse loading, with every click stuck behind it.
 */
function withinTime<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
	return Promise.race([work, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms).unref?.())]);
}
const VALID_SORTS = ['vote_count', 'vote_average', 'popularity', 'release_date_desc', 'release_date_asc'];

export const load: PageServerLoad = ({ url }) => {
	const settings = readSettings();
	const hideMode = browseHideMode();
	const hideWatched = hideMode !== 'off';
	const seen = hideWatched ? browseSeen() : null;
	// (`hiddenBrowse`, what was hidden by choice, comes with the layout: the tabs' menu saves that one.)
	const notShown = hiddenBrowseSections((settings.hiddenBrowse ?? '').split(',').filter(Boolean), settings.hideManga === '1', settings.hideAnime === '1');
	const hidden = new Set<string>(notShown);
	const hideManga = hidden.has('comics');
	const hideAnime = hidden.has('anime');
	const askedCat = url.searchParams.get('cat') ?? '';
	const cat = hidden.has(askedCat) ? '' : askedCat;
	const q = (url.searchParams.get('q') ?? '').trim();
	const isActors = cat === 'actors';
	const isComics = cat === 'comics';
	const comics = isComics ? comicFilters(url) : null;
	// Silently warm MangaDex Trending & All-time popular page 1 in the background so switching to
	// Manga & Webtoons (or changing sort) hits the 15-minute server cache immediately.
	if (!q && !hideManga) {
		const adultNow = browseShowsAdult();
		void comicBrowsePage({ query: '', genre: '', genres: [], excludeGenres: [], tags: [], excludeTags: [], kind: '', status: '', yearFrom: 0, yearTo: 0, sort: '', page: 1, adult: adultNow }).catch(() => {});
		void comicBrowsePage({ query: '', genre: '', genres: [], excludeGenres: [], tags: [], excludeTags: [], kind: '', status: '', yearFrom: 0, yearTo: 0, sort: 'popular', page: 1, adult: adultNow }).catch(() => {});
	}
	const category = CATEGORIES.includes(cat) ? cat : '';

	const mode: BrowseMode = url.searchParams.get('mode') === 'popular' ? 'popular' : 'trending';

	const region = watchRegion();

	const { filters, yearFrom, yearTo, sort, genre, genres, excludeGenres, animeGenres, animeExcludeGenres, tags, excludeTags } = parseMediaFilters(url, category);

	const actorRoleRaw = url.searchParams.get('role') ?? '';
	const VALID_ROLES: PersonRoleFilter[] = ['live', 'voice', 'directing', 'writing'];
	const actorRole: PersonRoleFilter | '' = VALID_ROLES.includes(actorRoleRaw as PersonRoleFilter) ? (actorRoleRaw as PersonRoleFilter) : '';
	const actorSort = url.searchParams.get('sort') === 'popular' ? 'popular' : 'trending';
	const actorLangRaw = url.searchParams.get('lang') ?? '';
	const actorLang = /^[a-z]{2}$/.test(actorLangRaw) ? actorLangRaw : '';

	return {
		q, cat: isComics || isActors ? cat : category, mode, yearFrom: yearFrom ?? null, yearTo: yearTo ?? null,
		sort: sort ?? null, actorRole, actorSort, actorLang, genre: genre ?? null, genres, excludeGenres, animeGenres, animeExcludeGenres, tags, excludeTags, tmdbEnabled: hasTmdbKey(), adult: browseShowsAdult(), allowAdultFilter: settings.allowAdultFilter === '1', browseHeadingStyle: settings.browseHeadingStyle || 'neon', browseHeadingColor: settings.browseHeadingColor || 'accent', groupFilms: browseGroupsFilms(),
		notShown, hideManga, hideAnime, hideWatched, hideMode,
		content: comics ? comicsFor(comics, seen) : isActors ? peopleFor(q, actorRole, actorSort, actorLang) : titlesFor(q, category, mode, region, filters, hidden, seen),
		comics
	};
};

async function comicsFor(filters: ReturnType<typeof comicFilters>, seen: BrowseSeen | null) {
	const page = await comicBrowsePage(filters);
	return {
		kind: 'comics' as const,
		shelf: page ? { ...page, results: filterSeenManga(page.results, seen), key: 'comics', label: '' } : null
	};
}

async function peopleFor(q: string, role: PersonRoleFilter | '', sort: 'trending' | 'popular', lang: string) {
	const localPeople = q.length >= 2 ? searchPeople(q) : [];
	const tmdbPeople = q.length >= 2 && hasTmdbKey() ? await withinTime(searchPeopleTmdb(q, 30), 10_000, []) : [];
	const seenNames = new Set(localPeople.map((p) => p.name.toLowerCase()));
	const people = [
		...localPeople.map((p) => ({
			key: `lib:${p.id}`,
			href: `/person/${p.id}`,
			name: p.name,
			photo: p.photo,
			subtitle: `${p.count} ${p.count === 1 ? 'title' : 'titles'} in library`,
			known: p.sample,
			inLibrary: true
		})),
		...tmdbPeople
			.filter((p) => !seenNames.has(p.name.toLowerCase()))
			.map((p) => ({
				key: p.sourceId,
				href: `/person/${p.sourceId}?name=${encodeURIComponent(p.name)}${p.photo ? `&photo=${encodeURIComponent(p.photo)}` : ''}`,
				name: p.name,
				photo: p.photo,
				subtitle: p.department,
				known: p.knownFor,
				inLibrary: false
			}))
	];
	// The first page and "Show more" use the same source (peopleByRoleTmdb): TMDB's own popular
	// people list was a different, noisy ranking and made page 2 jump to unrelated actors.
	const trending = !q && hasTmdbKey()
		? await withinTime(peopleByRoleTmdb((role || 'all') as PersonRoleFilter, 1, sort, lang), 15_000, [])
		: [];
	return { kind: 'people' as const, people, trending };
}

async function titlesFor(q: string, category: string, mode: BrowseMode, region: string, filters: BrowseFilters | undefined, hidden: ReadonlySet<string>, seen: BrowseSeen | null = null) {
	const { title, year } = parseTitle(q);
	const hideManga = hidden.has('comics');

	// Everything has manga in it too: the best known from the list Catalog comes with, so no search waits
	// for a manga site (each one did, 4.15.0 to 4.16.0). The page adds the rarer ones once you've stopped typing.
	const [foundAll, mangaRaw] = q
		? await Promise.all([
			withinTime(searchAll(title, { year, limit: 60, fuzzy: true }), 15_000, []),
			category || hideManga ? [] : mangaMatches(title, { adult: browseShowsAdult() }).catch(() => [])
		])
		: [[], []];
	const manga = seen ? mangaRaw.filter(({ card }) => !mangaIsSeen(seen, card)) : mangaRaw;
	const found = foundAll
		.filter((one) => !hidden.has(one.categorySlug))
		.filter((one) => !seen || !titleIsSeen(seen, one));
	const results = category ? found.filter((one) => one.categorySlug === category) : hideManga ? found : withManga(found, manga, title, year);

	// Rows from Stremio addons' lists come after TMDB's (sources/addons.ts), when nothing narrows
	// the page (their lists can't be filtered by year or genre) and the tab is one they have.
	const addonRows = !q && !filters && category !== 'anime' && !(category && hidden.has(category))
		? addonShelves(category as '' | 'movies' | 'tv') : Promise.resolve([]);
	const [tmdbShelvesAll, mangaRowRaw, fromAddons] = await Promise.all([
		q ? [] : withinTime(browseShelves(category || undefined, mode, region, filters, hidden), 15_000, []),
		q || category || hideManga ? null : withinTime(firstMangaForEverything(mode, filters).catch(() => null), 3_000, null),
		withinTime(addonRows, 15_000, [])
	]);
	const keepIfMore = <T extends { results: unknown[] }>(shelf: T, hadAny: boolean): T & { next?: boolean } => {
		const kept: T & { next?: boolean } = { ...shelf };
		if (!shelf.results.length && hadAny && seen) kept.next = true;
		return kept;
	};
	const tmdbShelves = tmdbShelvesAll
		.filter((shelf) => !hidden.has(shelf.key))
		.map((shelf) => keepIfMore({ ...shelf, results: filterSeenTitles(shelf.results, seen) }, shelf.results.length > 0))
		.filter((shelf) => shelf.results.length || shelf.next);
	const mangaRow = mangaRowRaw ? { ...mangaRowRaw, results: filterSeenManga(mangaRowRaw.results, seen) } : null;
	const visibleAddonShelves = fromAddons
		.map((shelf) => {
			const base = shelf.results.filter((item) => !hidden.has(item.categorySlug));
			return keepIfMore({ ...shelf, results: filterSeenTitles(base, seen) }, base.length > 0);
		})
		.filter((shelf) => shelf.results.length || shelf.next);
	const shelves = [
		...tmdbShelves,
		...(!hideManga && mangaRow && (mangaRow.results.length || mangaRow.next) ? [{ ...mangaRow, key: 'manga', label: '' }] : []),
		...visibleAddonShelves
	];

	return { kind: 'titles' as const, results: filterSeenMixed(results, seen), shelves };
}
