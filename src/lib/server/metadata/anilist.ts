import { askAniList, rememberAnime } from './anilistNodes';
import { plainText, fameScore, type SearchResult } from './types';
import { kept } from '../kept';

const QUERY = `
query ($search: String, $perPage: Int) {
  Page(perPage: $perPage) {
    media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
      id
      title { romaji english }
      startDate { year month day }
      episodes
      duration
      format
      popularity
      averageScore
      coverImage { large }
      relations { edges { relationType node { id format } } }
      description(asHtml: false)
    }
  }
}`;

export type AniListMedia = {
	id: number;
	title: { romaji: string | null; english: string | null };
	startDate: { year: number | null; month?: number | null; day?: number | null };
	episodes: number | null;
	duration: number | null;
	format: string | null;
	popularity: number | null;
	averageScore: number | null;
	coverImage: { large: string | null };
	description: string | null;
};

type MediaPage = { Page?: { media?: AniListMedia[] } };

/**
 * AniList popularity is how many users have the title on a list. Under a
 * thousand means almost nobody has heard of it — the "Black Widow" anime has
 * about 900, which is why it should never outrank the Marvel film.
 */
const scalePopularity = (members: number) => fameScore(members, 1_000, 400_000);

const FORMAT_LABELS: Record<string, string> = {
	// Short-episode and web-released series are still just series to whoever's watching.
	TV: 'Anime',
	TV_SHORT: 'Anime',
	MOVIE: 'Movie',
	SPECIAL: 'Special',
	OVA: 'OVA',
	ONA: 'Anime',
	MUSIC: 'Music'
};

/** Recent searches, so typing "jojo", deleting and retyping it doesn't ask again. */
const recentSearches = new Map<string, { results: SearchResult[]; at: number }>();
const SEARCH_MEMORY = 10 * 60 * 1000;

/**
 * AniList needs no API key and only contains anime, so every hit here is
 * confidently an anime — this is what makes "Darling in the Franxx" land in
 * the right category without you telling it.
 */
export async function searchAniList(query: string, perPage = 20): Promise<SearchResult[]> {
	const key = `${query.toLowerCase()}|${perPage}`;
	const recent = recentSearches.get(key);
	if (recent && Date.now() - recent.at < SEARCH_MEMORY) return recent.results;
	// (Nothing when AniList is busy or can't be reached: TMDB's results still show.)
	const media = (await askAniList<MediaPage>(QUERY, { search: query, perPage }, { ms: 8000 }))?.Page?.media;
	if (!media) return [];
	rememberAnime(media);

	const results = media.map(toResult);
	recentSearches.set(key, { results, at: Date.now() });
	if (recentSearches.size > 200) recentSearches.delete(recentSearches.keys().next().value!);
	return results;
}

/** One AniList record in the shape the rest of the app uses. */
export function toResult(item: AniListMedia): SearchResult {
	const title = item.title.english || item.title.romaji || 'Untitled';
	const alt =
		item.title.english && item.title.romaji !== item.title.english ? item.title.romaji : null;

	return {
		key: `anilist:${item.id}`,
		source: 'anilist',
		sourceId: String(item.id),
		title,
		altTitle: alt,
		year: item.startDate?.year ?? null,
		posterUrl: item.coverImage?.large ?? null,
		overview: plainText(item.description),
		categorySlug: 'anime',
		confident: true,
		kind: FORMAT_LABELS[item.format ?? ''] ?? 'Anime',
		episodesTotal: item.episodes ?? null,
		runtimeMinutes: item.duration ?? null,
		// AniList scores out of 100; everything else here is out of 10.
		externalRating: item.averageScore != null ? item.averageScore / 10 : null,
		externalVotes: item.popularity ?? null,
		popularity: scalePopularity(item.popularity ?? 0)
	};
}

// Browsing leaves out ecchi (suggestive) anime as well as adult ones: "I'm Dating a Dark Summoner"
// turned up on a TV. Searching still finds them.
const TRENDING = `
query ($perPage: Int, $page: Int, $sort: [MediaSort], $yearGreater: FuzzyDateInt, $yearLesser: FuzzyDateInt, $genre: String, $statusNot: MediaStatus) {
  Page(perPage: $perPage, page: $page) {
    pageInfo { hasNextPage }
    media(type: ANIME, sort: $sort, isAdult: false, genre_not_in: ["Ecchi", "Hentai"], startDate_greater: $yearGreater, startDate_lesser: $yearLesser, genre: $genre, status_not: $statusNot) {
      id
      title { romaji english }
      startDate { year month day }
      episodes
      duration
      format
      popularity
      averageScore
      coverImage { large }
      relations { edges { relationType node { id format } } }
      description(asHtml: false)
    }
  }
}`;

const TMDB_GENRE_TO_ANILIST: Record<number, string> = {
	28: 'Action', 12: 'Adventure', 35: 'Comedy', 18: 'Drama',
	14: 'Fantasy', 27: 'Horror', 9648: 'Mystery', 10749: 'Romance',
	878: 'Sci-Fi', 53: 'Thriller'
};

type BrowseSort = 'vote_count' | 'vote_average' | 'popularity' | 'release_date_desc' | 'release_date_asc';

const SORT_MAP: Record<BrowseSort, string[]> = {
	vote_count: ['POPULARITY_DESC'],
	vote_average: ['SCORE_DESC'],
	popularity: ['POPULARITY_DESC'],
	release_date_desc: ['START_DATE_DESC'],
	release_date_asc: ['START_DATE']
};

/**
 * The anime half of the browse page.
 *
 * `trending` is what's being watched this season; `popular` is how many people
 * have it on a list at all, which is the closest thing AniList has to all-time.
 */
export async function trendingAniList(
	perPage = 24,
	page = 1,
	mode: 'trending' | 'popular' = 'trending',
	filters?: { yearFrom?: number; yearTo?: number; sort?: BrowseSort; genre?: number }
): Promise<SearchResult[]> {
	const hasSort = filters?.sort && SORT_MAP[filters.sort];
	const sort = hasSort
		? SORT_MAP[filters!.sort!]
		: mode === 'popular' ? ['POPULARITY_DESC'] : ['TRENDING_DESC', 'POPULARITY_DESC'];
	const variables: Record<string, unknown> = { perPage, page, sort };

	if (filters?.yearFrom) variables.yearGreater = filters.yearFrom * 10000;
	if (filters?.yearTo) variables.yearLesser = (filters.yearTo + 1) * 10000;
	else if (filters?.sort === 'release_date_desc') variables.yearLesser = (new Date().getFullYear() + 1) * 10000;

	const aniGenre = filters?.genre ? TMDB_GENRE_TO_ANILIST[filters.genre] : undefined;
	if (aniGenre) variables.genre = aniGenre;

	const isDateSort = filters?.sort === 'release_date_desc' || filters?.sort === 'release_date_asc';
	if (isDateSort) variables.statusNot = 'NOT_YET_RELEASED';

	const media = (await askAniList<MediaPage>(TRENDING, variables, { ms: 8000 }))?.Page?.media;
	if (!media) return [];
	rememberAnime(media);
	const results = media.filter((m) => !isDateSort || m.startDate?.year != null).map(toResult);
	return results.length || mode === 'popular' || hasSort ? results : trendingAniList(perPage, page, 'popular', filters);
}

const A_MONTH = 30 * 24;

const BROWSE_QUERY = `
query ($page: Int, $perPage: Int, $sort: [MediaSort], $isAdult: Boolean, $genreIn: [String], $genreNotIn: [String], $tagIn: [String], $tagNotIn: [String], $yearGreater: FuzzyDateInt, $yearLesser: FuzzyDateInt) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { hasNextPage }
    media(type: ANIME, isAdult: $isAdult, genre_in: $genreIn, genre_not_in: $genreNotIn, tag_in: $tagIn, tag_not_in: $tagNotIn, startDate_greater: $yearGreater, startDate_lesser: $yearLesser, sort: $sort) {
      id
      title { romaji english }
      startDate { year month day }
      episodes
      duration
      format
      popularity
      averageScore
      coverImage { large }
      description(asHtml: false)
    }
  }
}`;

export type AnimeBrowseFilters = {
	yearFrom?: number;
	yearTo?: number;
	sort?: BrowseSort;
	animeGenres?: string[];
	animeExcludeGenres?: string[];
	tags?: string[];
	excludeTags?: string[];
};

/**
 * Anime Browse with AniList's own genres and tags: Isekai, Time Skip, Mecha, Sports and the rest.
 * TMDB has none of those descriptive tags. Returns [] when AniList has no answer.
 */
export async function browseAnimeAnilist(
	page: number,
	mode: 'trending' | 'popular',
	filters: AnimeBrowseFilters = {},
	adult = false
): Promise<SearchResult[]> {
	const sort = filters.sort && SORT_MAP[filters.sort]
		? SORT_MAP[filters.sort]
		: mode === 'popular' ? ['POPULARITY_DESC'] : ['TRENDING_DESC', 'POPULARITY_DESC'];
	const variables: Record<string, unknown> = { page, perPage: 30, sort };
	if (!adult) {
		variables.isAdult = false;
		variables.genreNotIn = [...new Set([...(filters.animeExcludeGenres ?? []), 'Ecchi', 'Hentai'])];
	} else if (filters.animeExcludeGenres?.length) {
		variables.genreNotIn = filters.animeExcludeGenres;
	}
	if (filters.animeGenres?.length) variables.genreIn = filters.animeGenres;
	if (filters.tags?.length) variables.tagIn = filters.tags;
	if (filters.excludeTags?.length) variables.tagNotIn = filters.excludeTags;
	if (filters.yearFrom) variables.yearGreater = filters.yearFrom * 10000;
	if (filters.yearTo) variables.yearLesser = (filters.yearTo + 1) * 10000;
	else if (filters.sort === 'release_date_desc') variables.yearLesser = (new Date().getFullYear() + 1) * 10000;
	const media = (await askAniList<MediaPage>(BROWSE_QUERY, variables, { ms: 10_000 }))?.Page?.media;
	if (!media) return [];
	rememberAnime(media as never);
	const dateSort = filters.sort === 'release_date_desc' || filters.sort === 'release_date_asc';
	return media.filter((m) => !dateSort || m.startDate?.year != null).map(toResult);
}

/**
 * AniList's other name for a title: the Japanese one in letters, or the English one.
 * Remembered for a month, and not asked while AniList wants Catalog to slow down (so title
 * pages and search, which need AniList most, aren't turned away because of this).
 */
export const fetchRomajiTitle = (title: string): Promise<string | null> =>
	kept<string>(`anilist-romaji|${title.toLowerCase()}`, A_MONTH, async () => {
		const answer = await askAniList<MediaPage>(QUERY, { search: title, perPage: 1 }, { ms: 8000 });
		if (!answer) return null;
		const { romaji, english } = answer.Page?.media?.[0]?.title ?? {};
		// ('' is kept too: it has no other name.)
		return [romaji, english].find((name) => name && name.toLowerCase() !== title.toLowerCase()) ?? '';
	}).then((name) => name || null);

const FILM_MAL_QUERY = `
query ($search: String) {
  Page(perPage: 6) {
    media(search: $search, type: ANIME, format_in: [MOVIE, OVA, SPECIAL, ONA], sort: SEARCH_MATCH) {
      idMal
      title { romaji english }
      startDate { year }
      episodes
    }
  }
}`;

export type AnimeFilmEntry = { id: number; episodes: number };

/**
 * MyAnimeList id and episode count of an anime film (or one-off OVA/special) by title and optional
 * year. Kept for a month. Some films are told in several parts on the sites (Memories is three
 * segments in one film and three episodes on HiAnime): `episodes` says how many.
 */
export const fetchAnimeFilm = (title: string, year = ''): Promise<AnimeFilmEntry | null> =>
	kept<AnimeFilmEntry | number>(`anilist-film-entry2|${title.toLowerCase()}|${year}`, A_MONTH, async () => {
		type FilmRow = { idMal: number | null; title: { romaji: string | null; english: string | null }; startDate: { year: number | null }; episodes: number | null };
		const answer = await askAniList<{ Page?: { media?: FilmRow[] } }>(FILM_MAL_QUERY, { search: title }, { ms: 8000 });
		if (!answer) return null;
		const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
		const hit = answer.Page?.media?.find(
			(m) =>
				m.idMal &&
				[m.title.english, m.title.romaji].some((name) => name && norm(name) === norm(title)) &&
				!(Number(year) && m.startDate.year && Math.abs(m.startDate.year - Number(year)) > 1)
		);
		// (0 is kept too: it has none.)
		return hit?.idMal ? { id: hit.idMal, episodes: Math.max(1, Math.trunc(Number(hit.episodes) || 1)) } : 0;
	}).then((entry) => (typeof entry === 'object' && entry ? entry : null));
