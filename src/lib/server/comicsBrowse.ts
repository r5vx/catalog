import { browseManga } from '$lib/server/mangaCatalog';
import { mangaDexBrowsePage } from '$lib/server/mangaDexBrowse';
import { filteredManga } from '$lib/server/mangaMetadata';
import { kept } from '$lib/server/kept';
import { mangaMatches } from '$lib/server/mangaTitles';
import { browseShowsAdult, type BrowseFilters, type BrowseMode } from '$lib/server/metadata';
import { mangaGenres, mangaHref, mangaKinds, mangaSorts, mangaStatuses, mangaTags, mangaTitleKey, type MangaBrowseCard } from '$lib/manga';

const validYear = (raw: string | null) => {
	const value = Number(raw);
	return Number.isInteger(value) && value >= 1900 && value <= new Date().getFullYear() + 1 ? value : 0;
};

const pickMany = (url: URL, key: string, allowed?: readonly string[]) => {
	const raw = url.searchParams.get(key) ?? '';
	if (!raw) return [] as string[];
	const items = raw.split(',').map(s => s.trim()).filter(Boolean).slice(0, 12);
	return allowed ? [...new Set(items.filter(v => allowed.includes(v)))] : [...new Set(items.filter(v => v.length <= 40))];
};

export function comicFilters(url: URL) {
	const query = (url.searchParams.get('q') ?? '').trim().slice(0, 120);
	const pick = (key: string, choices: readonly string[]) => {
		const value = url.searchParams.get(key) ?? '';
		return choices.includes(value) ? value : '';
	};
	const genre = pick('genre', mangaGenres);
	const genres = pickMany(url, 'genres', mangaGenres);
	const excludeGenres = pickMany(url, 'xgenres', mangaGenres);
	// Allow both curated mangaTags and any valid tag clicked from a manga title page
	const tags = pickMany(url, 'tags');
	const excludeTags = pickMany(url, 'xtags');
	const kind = pick('kind', [...Object.keys(mangaKinds), 'webtoon']);
	const status = pick('status', Object.keys(mangaStatuses));
	const sort = pick('sort', Object.keys(mangaSorts));
	const legacyYear = validYear(url.searchParams.get('year'));
	const yearFrom = validYear(url.searchParams.get('from')) || legacyYear;
	const yearTo = validYear(url.searchParams.get('to')) || legacyYear;
	const rawPage = Number(url.searchParams.get('page'));
	const page = Number.isInteger(rawPage) && rawPage > 0 && rawPage <= 100 ? rawPage : 1;
	const adult = browseShowsAdult();
	return { query, genre, genres, excludeGenres, tags, excludeTags, kind, status, yearFrom, yearTo, sort, page, adult };
}

/** Whether anything but the words typed picks what's shown. */
const narrowed = ({ genre, genres, excludeGenres, tags, excludeTags, kind, status, yearFrom, yearTo, sort }: ReturnType<typeof comicFilters>) =>
	Boolean(genre || genres.length || excludeGenres.length || tags.length || excludeTags.length || kind || status || yearFrom || yearTo || sort);

/** `quick`: for a search for everything. The four reading sites aren't searched when nobody else has it. */
export async function comicBrowsePage(filters: ReturnType<typeof comicFilters>, { quick = false } = {}) {
	const { query, sort, page } = filters;

	// Primary: MangaDex (fast 5 req/s, ~85k+ manga/manhwa/manhua/webtoons, tiny 256px thumbnails).
	// For "Highest rated" (sort === 'rating'), use AniList's global SCORE_DESC so true top-rated
	// classics (Berserk, Vagabond, Steel Ball Run, etc.) lead instead of MangaDex's Bayesian subset.
	if (sort !== 'rating') {
		const [md, best] = await Promise.all([
			mangaDexBrowsePage(filters),
			// (It marks some ordinary series "erotica", and leaves them out without 18+: Berserk, Vagabond.)
			query && page === 1 && !narrowed(filters) ? mangaMatches(query, { adult: filters.adult }).catch(() => []) : []
		]);
		if (md && (md.results.length > 0 || best.length || page > 1)) {
			const there = new Set(md.results.map((one) => one.key));
			const missed = best.filter((one) => one.match >= 2 && !there.has(one.card.key)).map((one) => one.card);
			return missed.length ? { ...md, results: [...missed, ...md.results] } : md;
		}
	}

	const matches = await filteredManga(filters);
	const results: MangaBrowseCard[] = (matches?.results ?? []).map(item => ({
		key: 'manga:' + item.id, source: 'manga', href: mangaHref(item.names[0] ?? item.title, item.year, undefined, undefined, undefined, item.id),
		title: item.title, year: item.year, kind: item.kind ?? 'Manga', posterUrl: item.cover, fallback: item.fallbackCover,
		overview: item.description, externalRating: item.score ? item.score / 10 : undefined
	}));
	if (results.length || matches?.next || !query || page !== 1 || narrowed(filters) || quick)
		return matches ? { results, next: matches.next && page < 100, page } : null;

	const { groups, unavailable } = await browseManga(query);
	const counts = new Map<string, number>();
	for (const [copy] of groups) {
		const key = mangaTitleKey(copy.title);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	for (const group of groups.slice(0, 48)) {
		const [copy] = group;
		const edition = counts.get(mangaTitleKey(copy.title))! > 1 ? copy.source + ':' + copy.id : undefined;
		const year = group.find(item => item.year)?.year;
		results.push({
			key: 'manga:' + copy.source + ':' + copy.id, source: 'manga', href: mangaHref(copy.title, year, undefined, undefined, edition),
			title: copy.title, year, kind: 'Manga', posterUrl: group.find(item => item.cover)?.cover
		});
	}
	return results.length || (matches && !unavailable.length) ? { results, next: false, page } : null;
}

/* ------------------------------------------------ in Everything */

/** Browse's genres for films and shows (TMDB's numbers), as manga sites name them. The rest (Animation, Documentary, Family, Western) have no manga. */
const GENRES: Record<number, string> = {
	28: 'Action', 12: 'Adventure', 35: 'Comedy', 80: 'Crime', 18: 'Drama', 14: 'Fantasy', 36: 'Historical',
	27: 'Horror', 9648: 'Mystery', 10749: 'Romance', 878: 'Sci-Fi', 53: 'Thriller', 10752: 'Military'
};

/** One genre both ways: TMDB's number, and the name on manga sites. */
export const genreIn = (genre: string): { number: number | undefined; name: string } => ({
	number: Number(genre) || Number(Object.keys(GENRES).find((one) => GENRES[Number(one)] === genre)) || undefined,
	name: Number(genre) ? (GENRES[Number(genre)] ?? '') : genre
});

const SORTS: Record<string, string> = { vote_count: 'popular', vote_average: 'rating', popularity: 'popular', release_date_desc: 'latest', release_date_asc: 'oldest' };

/** Manga beside the films, shows and anime on Everything's front page, under the same filters. Null when nobody answered. */
export async function mangaForEverything(mode: BrowseMode, page: number, filters?: BrowseFilters) {
	const wanted = [...new Set([...(filters?.genre ? [filters.genre] : []), ...(filters?.genres ?? [])])];
	if (wanted.some((one) => !GENRES[one])) return { results: [] as MangaBrowseCard[], next: false, page };
	return comicBrowsePage({
		query: '', genre: '', tags: [], excludeTags: [], kind: '', status: '', page, adult: browseShowsAdult(),
		genres: wanted.map((one) => GENRES[one]),
		excludeGenres: (filters?.excludeGenres ?? []).map((one) => GENRES[one]).filter(Boolean),
		yearFrom: filters?.yearFrom ?? 0,
		yearTo: filters?.yearTo ?? 0,
		sort: filters?.sort ? SORTS[filters.sort] : mode === 'popular' ? 'popular' : ''
	});
}

/** Its first page: the last one at once, looked up again behind it when it's an hour old, so Browse never waits for it. */
export const firstMangaForEverything = (mode: BrowseMode, filters?: BrowseFilters) =>
	filters
		? mangaForEverything(mode, 1, filters)
		: kept(`browse-manga2|${mode}|${browseShowsAdult() ? 'adult' : ''}`, 1, () => mangaForEverything(mode, 1), (page) => page.results.length > 0, { behind: 14 * 24 });
