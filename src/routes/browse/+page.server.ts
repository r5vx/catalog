import { searchAll, browseShelves, hasTmdbKey, browseShowsAdult, browseGroupsFilms, trendingPeopleTmdb, popularPeoplePage, peopleByRoleTmdb, searchPeopleTmdb, type BrowseMode, type BrowseFilters, type PersonRoleFilter } from '$lib/server/metadata';
import { existingSourceKeysWithIds, libraryPosters } from '$lib/server/db/queries';
import { searchPeople } from '$lib/server/db/people';
import { parseTitle } from '$lib/parseTitle';
import { watchRegion } from '$lib/server/metadata/providers';
import { addonShelves } from '$lib/server/sources/addons';
import { comicBrowsePage, comicFilters } from '$lib/server/comicsBrowse';
import { readSettings } from '$lib/server/settings';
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
	const q = (url.searchParams.get('q') ?? '').trim();
	const cat = url.searchParams.get('cat') ?? '';
	const isActors = cat === 'actors';
	const isComics = cat === 'comics';
	const comics = isComics ? comicFilters(url) : null;
	// Silently warm MangaDex Trending & All-time popular page 1 in the background so switching to
	// Manga & Webtoons (or changing sort) hits the 15-minute server cache immediately.
	if (!q) {
		const adultNow = browseShowsAdult();
		void comicBrowsePage({ query: '', genre: '', genres: [], excludeGenres: [], tags: [], excludeTags: [], kind: '', status: '', yearFrom: 0, yearTo: 0, sort: '', page: 1, adult: adultNow }).catch(() => {});
		void comicBrowsePage({ query: '', genre: '', genres: [], excludeGenres: [], tags: [], excludeTags: [], kind: '', status: '', yearFrom: 0, yearTo: 0, sort: 'popular', page: 1, adult: adultNow }).catch(() => {});
	}
	const category = CATEGORIES.includes(cat) ? cat : '';

	const mode: BrowseMode = url.searchParams.get('mode') === 'popular' ? 'popular' : 'trending';

	const region = watchRegion();

	const yearFrom = Number(url.searchParams.get('from')) || undefined;
	const yearTo = Number(url.searchParams.get('to')) || undefined;
	const sortRaw = url.searchParams.get('sort') ?? '';
	const sort = VALID_SORTS.includes(sortRaw) ? sortRaw as BrowseFilters['sort'] : undefined;
	const genre = Number(url.searchParams.get('genre')) || undefined;
	const parseNumList = (key: string) => [...new Set((url.searchParams.get(key) ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 12);
	const genres = parseNumList('genres');
	const excludeGenres = parseNumList('xgenres');

	const filters: BrowseFilters | undefined =
		(yearFrom || yearTo || sort || genre || genres.length || excludeGenres.length)
			? { yearFrom, yearTo, sort, genre, genres: genres.length ? genres : undefined, excludeGenres: excludeGenres.length ? excludeGenres : undefined }
			: undefined;

	const actorRoleRaw = url.searchParams.get('role') ?? '';
	const VALID_ROLES: PersonRoleFilter[] = ['live', 'voice', 'directing', 'writing'];
	const actorRole: PersonRoleFilter | '' = VALID_ROLES.includes(actorRoleRaw as PersonRoleFilter) ? (actorRoleRaw as PersonRoleFilter) : '';
	const actorSort = url.searchParams.get('sort') === 'popular' ? 'popular' : 'trending';
	const actorLangRaw = url.searchParams.get('lang') ?? '';
	const actorLang = /^[a-z]{2}$/.test(actorLangRaw) ? actorLangRaw : '';

	return {
		q, cat: isComics || isActors ? cat : category, mode, yearFrom: yearFrom ?? null, yearTo: yearTo ?? null,
		sort: sort ?? null, actorRole, actorSort, actorLang, genre: genre ?? null, genres, excludeGenres, owned: existingSourceKeysWithIds(),
		posters: libraryPosters(), tmdbEnabled: hasTmdbKey(), adult: browseShowsAdult(), allowAdultFilter: readSettings().allowAdultFilter === '1', browseHeadingStyle: readSettings().browseHeadingStyle || 'neon', browseHeadingColor: readSettings().browseHeadingColor || 'accent', groupFilms: browseGroupsFilms(),
		content: comics ? comicsFor(comics) : isActors ? peopleFor(q, actorRole, actorSort, actorLang) : titlesFor(q, category, mode, region, filters),
		comics
	};
};

async function comicsFor(filters: ReturnType<typeof comicFilters>) {
	const page = await comicBrowsePage(filters);
	return { kind: 'comics' as const, shelf: page ? { ...page, key: 'comics', label: '' } : null };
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
			subtitle: `${p.count} ${p.count === 1 ? 'title' : 'titles'} in library${p.sample ? ` · ${p.sample}` : ''}`,
			inLibrary: true
		})),
		...tmdbPeople
			.filter((p) => !seenNames.has(p.name.toLowerCase()))
			.map((p) => ({
				key: p.sourceId,
				href: `/person/${p.sourceId}?name=${encodeURIComponent(p.name)}${p.photo ? `&photo=${encodeURIComponent(p.photo)}` : ''}`,
				name: p.name,
				photo: p.photo,
				subtitle: [p.department, p.knownFor].filter(Boolean).join(' · '),
				inLibrary: false
			}))
	];
	const trending = !q && hasTmdbKey()
		? await withinTime(
			role || lang || sort === 'popular'
				? peopleByRoleTmdb((role || 'all') as PersonRoleFilter, 1, sort, lang)
				: trendingPeopleTmdb(),
			15_000,
			[]
		)
		: [];
	return { kind: 'people' as const, people, trending };
}

async function titlesFor(q: string, category: string, mode: BrowseMode, region: string, filters?: BrowseFilters) {
	const { title, year } = parseTitle(q);

	const [found, mangaFound] = q
		? await Promise.all([
			withinTime(searchAll(title, { year, limit: 60, fuzzy: true }), 15_000, []),
			!category
				? withinTime(
					comicBrowsePage({
						query: q, genre: '', genres: [], excludeGenres: [], tags: [], excludeTags: [],
						kind: '', status: '', yearFrom: 0, yearTo: 0, sort: '', page: 1, adult: browseShowsAdult()
					}),
					8_000,
					null
				)
				: Promise.resolve(null)
		])
		: [[], null];

	const videoResults = category ? found.filter((one) => one.categorySlug === category) : found;
	const mangaResults = !category && mangaFound?.results?.length ? mangaFound.results.slice(0, 12) : [];
	const results = mangaResults.length
		? [...videoResults.slice(0, 8), ...mangaResults.slice(0, 4), ...videoResults.slice(8), ...mangaResults.slice(4)]
		: videoResults;

	// Rows from Stremio addons' lists come after TMDB's (sources/addons.ts), when nothing narrows
	// the page (their lists can't be filtered by year or genre) and the tab is one they have.
	const addonRows = !q && !filters && category !== 'anime' ? addonShelves(category as '' | 'movies' | 'tv') : Promise.resolve([]);
	const [tmdbShelves, fromAddons] = await Promise.all([
		q ? [] : withinTime(browseShelves(category || undefined, mode, region, filters), 15_000, []),
		withinTime(addonRows, 15_000, [])
	]);
	const shelves = [...tmdbShelves, ...fromAddons];

	return { kind: 'titles' as const, results, shelves };
}
