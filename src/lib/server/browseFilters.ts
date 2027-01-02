import { ANIME_GENRES } from '$lib/browseTaxonomy';
import type { BrowseFilters, BrowseSort } from './metadata/tmdb';

const VALID_SORTS: BrowseSort[] = ['vote_count', 'vote_average', 'popularity', 'release_date_desc', 'release_date_asc'];
const ANIME_GENRE_NAMES = new Set(ANIME_GENRES.map((g) => g.value));
const LEGACY_ANIME_GENRE: Record<number, string> = {
	28: 'Action', 12: 'Adventure', 35: 'Comedy', 18: 'Drama', 14: 'Fantasy', 27: 'Horror',
	9648: 'Mystery', 10749: 'Romance', 878: 'Sci-Fi', 53: 'Thriller'
};

const pickList = (url: URL, key: string, max = 12): string[] => {
	const raw = url.searchParams.get(key) ?? '';
	if (!raw) return [];
	return [...new Set(raw.split(',').map((s) => s.trim()).filter((s) => s && s.length <= 40))].slice(0, max);
};
const pickNums = (url: URL, key: string): number[] => [...new Set((url.searchParams.get(key) ?? '').split(',')
	.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 12);

/**
 * Browse's URL filters for Movies, TV, Anime and Everything. Each tab reads its own vocabulary:
 * TMDB genre numbers for films/series, AniList genre names and tags for Anime. Manga has its own
 * parser in comicsBrowse.ts. Unknown tokens are dropped instead of turning the whole filter off.
 */
export function parseMediaFilters(url: URL, cat: string) {
	const yearFrom = Number(url.searchParams.get('from')) || undefined;
	const yearTo = Number(url.searchParams.get('to')) || undefined;
	const sortRaw = url.searchParams.get('sort') ?? '';
	const sort = VALID_SORTS.includes(sortRaw as BrowseSort) ? sortRaw as BrowseSort : undefined;

	if (cat === 'anime') {
		const single = url.searchParams.get('genre') ?? '';
		const singleNum = Number(single);
		const genres = pickList(url, 'genres').filter((g) => ANIME_GENRE_NAMES.has(g));
		const excludeGenres = pickList(url, 'xgenres').filter((g) => ANIME_GENRE_NAMES.has(g));
		// Old bookmarked TMDB-number links (and links from before this tab had its own genres) still work.
		for (const id of pickNums(url, 'genres')) {
			const mapped = LEGACY_ANIME_GENRE[id];
			if (mapped && !genres.includes(mapped)) genres.push(mapped);
		}
		for (const id of pickNums(url, 'xgenres')) {
			const mapped = LEGACY_ANIME_GENRE[id];
			if (mapped && !excludeGenres.includes(mapped)) excludeGenres.push(mapped);
		}
		if (single && ANIME_GENRE_NAMES.has(single) && !genres.includes(single)) genres.push(single);
		else if (Number.isInteger(singleNum) && LEGACY_ANIME_GENRE[singleNum] && !genres.includes(LEGACY_ANIME_GENRE[singleNum])) genres.push(LEGACY_ANIME_GENRE[singleNum]);
		const tags = pickList(url, 'tags');
		const excludeTags = pickList(url, 'xtags');
		const filters: BrowseFilters | undefined =
			(yearFrom || yearTo || sort || genres.length || excludeGenres.length || tags.length || excludeTags.length)
				? {
					yearFrom, yearTo, sort,
					animeGenres: genres.length ? genres : undefined,
					animeExcludeGenres: excludeGenres.length ? excludeGenres : undefined,
					tags: tags.length ? tags : undefined,
					excludeTags: excludeTags.length ? excludeTags : undefined
				}
				: undefined;
		return { filters, yearFrom, yearTo, sort, genre: null as number | null, genres: [] as number[], excludeGenres: [] as number[], animeGenres: genres, animeExcludeGenres: excludeGenres, tags, excludeTags };
	}

	const genreNum = Number(url.searchParams.get('genre'));
	const genre = Number.isInteger(genreNum) && genreNum > 0 ? genreNum : undefined;
	const genres = pickNums(url, 'genres');
	const excludeGenres = pickNums(url, 'xgenres');
	const filters: BrowseFilters | undefined =
		(yearFrom || yearTo || sort || genre || genres.length || excludeGenres.length)
			? { yearFrom, yearTo, sort, genre, genres: genres.length ? genres : undefined, excludeGenres: excludeGenres.length ? excludeGenres : undefined }
			: undefined;
	return { filters, yearFrom, yearTo, sort, genre: genre ?? null, genres, excludeGenres, animeGenres: [] as string[], animeExcludeGenres: [] as string[], tags: [] as string[], excludeTags: [] as string[] };
}
