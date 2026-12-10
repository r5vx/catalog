import { browseManga } from '$lib/server/mangaCatalog';
import { mangaDexBrowsePage } from '$lib/server/mangaDexBrowse';
import { filteredManga } from '$lib/server/mangaMetadata';
import { browseShowsAdult } from '$lib/server/metadata';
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

export async function comicBrowsePage(filters: ReturnType<typeof comicFilters>) {
	const { query, genre, genres, excludeGenres, tags, excludeTags, kind, status, yearFrom, yearTo, sort, page } = filters;

	// Primary: MangaDex (fast 5 req/s, ~85k+ manga/manhwa/manhua/webtoons, tiny 256px thumbnails).
	// For "Highest rated" (sort === 'rating'), use AniList's global SCORE_DESC so true top-rated
	// classics (Berserk, Vagabond, Steel Ball Run, etc.) lead instead of MangaDex's Bayesian subset.
	if (sort !== 'rating') {
		const md = await mangaDexBrowsePage(filters);
		if (md && (md.results.length > 0 || page > 1)) return md;
	}

	const matches = await filteredManga(filters);
	const results: MangaBrowseCard[] = (matches?.results ?? []).map(item => ({
		key: 'manga:' + item.id, source: 'manga', href: mangaHref(item.names[0] ?? item.title, item.year, undefined, undefined, undefined, item.id),
		title: item.title, year: item.year, kind: item.kind ?? 'Manga', posterUrl: item.cover, fallback: item.fallbackCover,
		overview: item.description, externalRating: item.score ? item.score / 10 : undefined
	}));
	const hasFilters = Boolean(genre || genres.length || excludeGenres.length || tags.length || excludeTags.length || kind || status || yearFrom || yearTo || sort);
	if (results.length || matches?.next || !query || page !== 1 || hasFilters)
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
