import { searchTmdb, trendingTmdb, trendingAnimeTmdb, trendingPeopleTmdb, popularPeoplePage, peopleByRoleTmdb, searchPeopleTmdb, hasTmdbKey, browseShowsAdult, type BrowseFilters, type PersonRoleFilter } from './tmdb';
import { browseAnimeAnilist } from './anilist';
export { trendingPeopleTmdb, popularPeoplePage, peopleByRoleTmdb, searchPeopleTmdb, type PersonRoleFilter };
import { normalizeTitle, withoutQualifier, type SearchResult } from './types';
import { watchRegion as getWatchRegion } from './providers';
import { hasNumberToSwap, numbersAsDigits } from '../../numberWords';
import { keepBounded } from '../boundedCache';
import { filmHasShow, noteShows, showKeysReady } from '../showFilms';
import { readSettings } from '../settings';
import type { MangaMatch } from '../mangaTitles';
import type { MangaBrowseCard } from '$lib/manga';

/** Browse → Filter "Films under their show" (on unless turned off): an anime's films are in its Specials tab, not beside it. */
export const browseGroupsFilms = () => readSettings().browseFilmsApart !== '1';

export { hasTmdbKey, browseShowsAdult };
export type { SearchResult, BrowseFilters };

const ARTICLES = /^(the|a|an)\s+/;

function stripArticle(s: string): string {
	return s.replace(ARTICLES, '');
}

function editDistance(a: string, b: string): number {
	if (a.length > b.length) [a, b] = [b, a];
	let prev = Array.from({ length: a.length + 1 }, (_, i) => i);
	for (let j = 1; j <= b.length; j++) {
		const curr = [j];
		for (let i = 1; i <= a.length; i++) {
			curr[i] = a[i - 1] === b[j - 1]
				? prev[i - 1]
				: 1 + Math.min(prev[i - 1], prev[i], curr[i - 1]);
		}
		prev = curr;
	}
	return prev[a.length];
}

function fuzzyClose(a: string, b: string): boolean {
	const threshold = a.length <= 5 ? 1 : Math.floor(a.length * 0.25);
	const collapsed = (s: string) => s.replace(/\s+/g, '');
	const d1 = editDistance(a, b);
	if (d1 <= threshold) return true;
	const d2 = editDistance(collapsed(a), collapsed(b));
	return d2 <= threshold;
}

const PHONETIC_SWAPS: [string, string][] = [
	['aw', 'au'], ['au', 'aw'], ['ee', 'ea'], ['ea', 'ee'],
	['oo', 'ou'], ['ou', 'oo'], ['ei', 'ie'], ['ie', 'ei'],
	['ck', 'k'], ['k', 'ck'], ['ph', 'f'], ['f', 'ph'],
];

function phoneticVariants(q: string): string[] {
	const out: string[] = [];
	for (const [from, to] of PHONETIC_SWAPS) {
		if (q.includes(from)) out.push(q.replace(from, to));
	}
	return out;
}

const collapse = (s: string) => s.replace(/\s+/g, '');

function scoreQuery(q: string, candidates: string[]): number {
	const qNoArticle = stripArticle(q);
	const qCollapsed = collapse(qNoArticle);
	let best = 0;
	for (const candidate of candidates) {
		const cNoArticle = stripArticle(candidate);
		const cCollapsed = collapse(cNoArticle);
		if (candidate === q || cNoArticle === qNoArticle || cCollapsed === qCollapsed)
			best = Math.max(best, 3);
		else if (candidate.startsWith(q) || candidate.endsWith(q)
			|| cNoArticle.startsWith(qNoArticle) || cNoArticle.endsWith(qNoArticle)
			|| cCollapsed.startsWith(qCollapsed) || cCollapsed.endsWith(qCollapsed))
			best = Math.max(best, 2);
		else if (candidate.includes(q) || cNoArticle.includes(qNoArticle)
			|| cCollapsed.includes(qCollapsed))
			best = Math.max(best, 1);
		else if (hasEveryWord(cNoArticle, qNoArticle)) best = Math.max(best, 1);
		else if (fuzzyClose(cNoArticle, qNoArticle)) best = Math.max(best, 0.5);
	}
	return best;
}

/** Every word typed is in the title, others between them or not: "harry potter goblet". The last may be half typed. */
export function hasEveryWord(title: string, query: string): boolean {
	const typed = query.split(' ');
	if (typed.length < 2) return false;
	const words = title.split(' ');
	return typed.every((one, i) => words.some((word) => (i === typed.length - 1 ? word.startsWith(one) : word === one)));
}

/** 3 = exact title, 2 = starts with, 1 = contains, 0.5 = fuzzy close, 0 = neither. */
function matchScore(result: Pick<SearchResult, 'title' | 'altTitle'>, query: string, fuzzy = false): number {
	const q = normalizeTitle(query);
	if (!q) return 0;

	const candidates = [result.title, result.altTitle].filter(Boolean).map((t) => normalizeTitle(t!));

	let best = scoreQuery(q, candidates);
	// Numbers one to ten written either way: "Fantastic Four" finds "The Fantastic 4" (numberWords.ts).
	if (hasNumberToSwap(q)) best = Math.max(best, scoreQuery(numbersAsDigits(q), candidates.map(numbersAsDigits)));
	if (fuzzy && best < 1) {
		for (const variant of phoneticVariants(q)) {
			best = Math.max(best, Math.min(scoreQuery(variant, candidates), 1));
			if (best >= 1) break;
		}
	}
	return best;
}

/**
 * How results get ordered.
 *
 * How well the title matches comes first and can't be outweighed — searching
 * "Fantastic Four" should never hand you Avengers just because it's bigger.
 * Within titles that match equally well, the better known one wins, which is
 * why "Iron Man" gives you the film rather than the obscure anime of the same
 * name. A year you supplied breaks the remaining ties.
 */
const DEPRIORITIZED_KINDS = new Set(['Music', 'Special', 'OVA']);

const LATER_SEASON = /\b(season|part|cour)\s*([2-9]|\d{2})\b|\b([2-9]|\d{2})(nd|rd|th) season\b/i;

type Scorable = Pick<SearchResult, 'title' | 'altTitle' | 'year' | 'posterUrl' | 'kind' | 'popularity'>;

function scoreOf(result: Scorable, query: string, year: number | null, fuzzy = false, match = matchScore(result, query, fuzzy)): number {
	const yearMatches = year !== null && result.year === year;
	const quality = result.posterUrl ? 1 : 0.4;
	const kindPenalty = DEPRIORITIZED_KINDS.has(result.kind) ? 0.15 : 1;
	// "Saiki K." should open on the show itself, not its season 2 — unless you asked for a season.
	const laterSeason = LATER_SEASON.test(result.title) && !/\d/.test(query) ? 3 : 0;
	// A film or show out this year or last hasn't gathered the ratings its fame is measured by yet:
	// a well-known new one gets up to 8 more, so "Fantastic Four" shows First Steps (2025) near the
	// top, above the 1994 and 1967 ones. Little-known new things get next to nothing from it.
	const thisYear = new Date().getFullYear();
	const newAndKnown = match > 0 && result.year != null && result.year >= thisYear - 1 ? result.popularity * 8 : 0;
	// For very short queries ("ba", "sp"), fame matters more than an exact match on an obscure 2-letter title.
	const shortQuery = normalizeTitle(query).length <= 3;
	const matchWeight = shortQuery ? Math.min(match, 2) * 8 : match * 10;
	const popWeight = shortQuery ? 45 : 20;

	return (
		matchWeight * quality * kindPenalty + //  music/specials sink to the bottom
		(yearMatches && match > 0 ? 28 : yearMatches ? 4 : 0) + // explicit year match puts that release on top
		result.popularity * popWeight + //        separates blockbusters from obscurities within a tier
		newAndKnown -
		laterSeason
	);
}

type Scored = { result: SearchResult; score: number };

/**
 * Anime shows exist in both providers. When AniList and TMDB return what is
 * clearly the same thing, keep AniList — it knows episode counts and seasons.
 * For anything else, the better score wins.
 */
function dedupe(scored: Scored[]): Scored[] {
	const seen = new Map<string, Scored>();

	for (const item of scored) {
		// The category has to be part of this. "Star Wars: The Clone Wars" is both
		// a 2008 series AND a 2008 film — same title, same year, different things.
		// Without the category they collapsed into one and the film vanished.
		const fingerprint = [
			normalizeTitle(item.result.title),
			item.result.year ?? '?',
			item.result.categorySlug
		].join('|');

		const existing = seen.get(fingerprint);

		if (!existing) {
			seen.set(fingerprint, item);
			continue;
		}

		const bothAnime =
			item.result.categorySlug === 'anime' && existing.result.categorySlug === 'anime';

		const preferNew = bothAnime
			? item.result.source === 'anilist' && existing.result.source !== 'anilist'
			: item.score > existing.score;

		if (preferNew) seen.set(fingerprint, item);
	}

	return [...seen.values()];
}

type SearchOptions = { year?: number | null; limit?: number; fuzzy?: boolean };

const suggestionCache = new Map<string, { at: number; value: string | null }>();

/** Ask Wikipedia's free search API for a spelling suggestion ("incepton" -> "inception"). */
async function wikiDidYouMean(query: string): Promise<string | null> {
	const key = normalizeTitle(query);
	if (key.length < 4) return null;
	const hit = suggestionCache.get(key);
	if (hit && Date.now() - hit.at < 24 * 60 * 60 * 1000) return hit.value;
	try {
		const url = new URL('https://en.wikipedia.org/w/api.php');
		url.searchParams.set('action', 'query');
		url.searchParams.set('list', 'search');
		url.searchParams.set('srsearch', query);
		url.searchParams.set('srinfo', 'suggestion');
		url.searchParams.set('srlimit', '1');
		url.searchParams.set('format', 'json');
		const res = await fetch(url, {
			headers: { 'User-Agent': 'Catalog/1.0 (personal media library)' },
			signal: AbortSignal.timeout(1000)
		});
		if (!res.ok) return null;
		const data = (await res.json()) as { query?: { searchinfo?: { suggestion?: string } } };
		const suggestion = data.query?.searchinfo?.suggestion?.trim() || null;
		const cleaned = suggestion && normalizeTitle(suggestion) !== key ? suggestion : null;
		keepBounded(suggestionCache, key, { at: Date.now(), value: cleaned }, 256);
		return cleaned;
	} catch {
		return null;
	}
}

/** Search and return one ranked list. */
export async function searchAll(
	query: string,
	{ year = null, limit = 12, fuzzy = false }: SearchOptions = {}
): Promise<SearchResult[]> {
	const trimmed = query.trim();
	if (trimmed.length < 2) return [];

	// Extract a trailing year ("spiderman 1967", "Batman (1989)") when there is a title before it,
	// while still searching the literal string too (so titles like "Blade Runner 2049" still match).
	const yearMatch = year === null ? trimmed.match(/^(.+?)\s*\(?((?:18|19|20)\d{2})\)?$/) : null;
	const parsedTitle = yearMatch && yearMatch[1].trim().length >= 2 ? yearMatch[1].trim() : null;
	const effectiveYear = parsedTitle ? Number(yearMatch![2]) : year;
	const effectiveQuery = parsedTitle ?? trimmed;

	// TMDB only: it has the anime too, one card per show with its seasons inside, and answers
	// at once. AniList, asked as well, made searches wait up to six seconds (and used up the
	// thirty questions a minute it allows, which opening a title needed).
	let found = await searchTmdb(effectiveQuery, fuzzy, effectiveYear);
	if (parsedTitle) {
		const literal = await searchTmdb(trimmed, false);
		if (literal.length) {
			const byKey = new Map(found.map((r) => [r.key, r]));
			for (const r of literal) if (!byKey.has(r.key)) byKey.set(r.key, r);
			found = [...byKey.values()];
		}
	}
	let ranked = rankResults(found, effectiveQuery, { year: effectiveYear, limit, fuzzy });

	// When no title found has what was typed in it (e.g. "incepton", "avngers"), try Wikipedia's
	// "did you mean" spelling suggestion and merge the results. Only then: it takes up to a second.
	if (fuzzy && effectiveQuery.length >= 4) {
		const topMatch = Math.max(0, ...ranked.slice(0, 3).map((one) => matchScore(one, effectiveQuery, false)));
		if (topMatch < 1) {
			const corrected = await wikiDidYouMean(effectiveQuery);
			if (corrected) {
				const extra = await searchTmdb(corrected, false, effectiveYear);
				if (extra.length) {
					const byKey = new Map<string, SearchResult>();
					for (const r of extra) byKey.set(r.key, r);
					for (const r of found) if (!byKey.has(r.key)) byKey.set(r.key, r);
					ranked = rankResults([...byKey.values()], corrected, { year: effectiveYear, limit, fuzzy: true });
				}
			}
		}
	}

	return ranked;
}

/** Search results in the order they're shown: best match first, then the better known (scoreOf). */
export function rankResults(found: SearchResult[], query: string, { year = null, limit = 12, fuzzy = false }: SearchOptions = {}): SearchResult[] {
	const scored = found.map((result) => ({
		result,
		score: scoreOf(result, query, year, fuzzy)
	}));

	const ranked = dedupe(scored)
		.sort((a, b) => b.score - a.score)
		.map((item) => item.result)
		.slice(0, limit * 3);

	return sameShowOnce(ranked).slice(0, limit);
}

/**
 * Manga in among the films, shows and anime a search found, each where its score puts it; those stay in
 * their order. As well known as its anime or film, it comes after it: the one to watch first. One of the
 * same name among the first three always does (Frieren's anime, then its manga).
 */
const WATCHED_FIRST = 6;
export function withManga(found: SearchResult[], manga: MangaMatch[], query: string, year: number | null = null): (SearchResult | MangaBrowseCard)[] {
	const same = (title: string) => normalizeTitle(withoutQualifier(title));
	const first = found.slice(0, 3).map((one) => same(one.title));
	const scored = manga
		.map(({ card, match, popularity }) => ({
			card,
			/** Where the film or show of its name is (-1: there's none). */
			own: first.indexOf(same(card.title)),
			score: scoreOf({ title: card.title, altTitle: null, year: card.year ?? null, posterUrl: card.posterUrl ?? null, kind: card.kind, popularity }, query, year, false, match) - WATCHED_FIRST
		}))
		.sort((a, b) => b.score - a.score);
	const out: (SearchResult | MangaBrowseCard)[] = [];
	for (const [at, one] of found.entries()) {
		const score = scoreOf(one, query, year, true);
		for (let next = -2; next !== -1; ) {
			next = scored.findIndex((each) => each.score > score && each.own < at);
			if (next >= 0) out.push(...scored.splice(next, 1).map(({ card }) => card));
		}
		out.push(one);
	}
	return [...out, ...scored.map(({ card }) => card)];
}

/** After seasons fold into a first-season card, TMDB's copy of that same show can be left over. */
function sameShowOnce(results: SearchResult[]): SearchResult[] {
	const seen = new Map<string, number>();
	const out: SearchResult[] = [];
	for (const result of results) {
		// AniList's "(TV)" on the end mustn't stop it matching TMDB's copy of the same show.
		const fingerprint = [normalizeTitle(withoutQualifier(result.title)), result.year ?? '?', result.categorySlug].join('|');
		const at = seen.get(fingerprint);
		if (at === undefined) {
			seen.set(fingerprint, out.length);
			out.push(result);
		} else if (result.source === 'anilist' && out[at].source !== 'anilist' && result.categorySlug === 'anime') {
			out[at] = result;
		}
	}
	return out;
}

/** The handful of best guesses for a title, used by the bulk importer. */
export async function bestMatch(title: string, year: number | null = null) {
	return searchAll(title, { year, limit: 5 });
}


/* ---------------------------------------------------------------- browsing */

export type BrowseMode = 'trending' | 'popular';

export type Shelf = {
	key: string;
	label: string;
	results: SearchResult[];
	/** Which page these came from, so "show more" knows what to ask for next. */
	page: number;
};

export const BROWSE_CATEGORIES = ['movies', 'tv', 'anime'] as const;

const LABELS: Record<string, Record<BrowseMode, string>> = {
	movies: { trending: 'Movies people are watching', popular: 'The biggest movies of all time' },
	tv: { trending: 'Shows people are watching', popular: 'The biggest shows of all time' },
	anime: { trending: 'Anime people are watching', popular: 'The biggest anime of all time' }
};

/** One category, one page of it. Everything else here is built on this. */
const browseCache = new Map<string, { data: SearchResult[]; time: number }>();
const BROWSE_TTL = 10 * 60 * 1000;

/** A stable key for the filters that matter; no filters (or an all-empty object) is the same as none. */
function browseFilterKey(filters?: BrowseFilters): string {
	if (!filters) return '';
	const list = (values?: string[] | number[]) => [...(values ?? [])].map(String).sort().join(',');
	const fields = [
		filters.yearFrom ?? '',
		filters.yearTo ?? '',
		filters.sort ?? '',
		filters.genre ?? '',
		list(filters.genres),
		list(filters.excludeGenres),
		list(filters.animeGenres),
		list(filters.animeExcludeGenres),
		list(filters.tags),
		list(filters.excludeTags)
	];
	return fields.some((field) => field !== '') ? fields.join('-') : '';
}

export async function browsePage(
	category: string,
	mode: BrowseMode,
	page: number,
	region?: string,
	filters?: BrowseFilters
): Promise<SearchResult[]> {
	const filterKey = browseFilterKey(filters);
	const key = `${category}:${mode}:${page}:${region ?? ''}:${filterKey}:${browseShowsAdult() ? 'adult' : ''}:${browseGroupsFilms() ? 'grouped' : ''}`;
	const cached = browseCache.get(key);
	if (cached && Date.now() - cached.time < BROWSE_TTL) return cached.data;
	// Older than that: shown straight away, and fetched fresh behind it for next time.
	if (cached) {
		if (!refreshing.has(key)) {
			refreshing.add(key);
			fetchBrowsePage(category, mode, page, region, filters)
				.then((data) => keepBounded(browseCache, key, { data, time: Date.now() }, 256))
				.catch(() => {})
				.finally(() => refreshing.delete(key));
		}
		return cached.data;
	}

	let data: SearchResult[];
	try {
		data = await fetchBrowsePage(category, mode, page, region, filters);
	} catch {
		// (TMDB didn't answer: asked again next time.)
		return [];
	}
	// An empty page is the end of a list, and kept like any other: the anime shelf's second and third
	// were asked for again on every visit, and Browse and the TV's home waited for them (2026-12-12).
	if (data.length || hasTmdbKey()) keepBounded(browseCache, key, { data, time: Date.now() }, 256);
	return data;
}

const refreshing = new Set<string>();

async function fetchBrowsePage(
	category: string,
	mode: BrowseMode,
	page: number,
	region?: string,
	filters?: BrowseFilters
): Promise<SearchResult[]> {
	let data: SearchResult[];
	if (category === 'anime') {
		const byAniList = Boolean(filters?.animeGenres?.length || filters?.animeExcludeGenres?.length || filters?.tags?.length || filters?.excludeTags?.length);
		data = byAniList
			? await browseAnimeAnilist(page, mode, {
				yearFrom: filters?.yearFrom, yearTo: filters?.yearTo, sort: filters?.sort,
				animeGenres: filters?.animeGenres, animeExcludeGenres: filters?.animeExcludeGenres,
				tags: filters?.tags, excludeTags: filters?.excludeTags
			}, browseShowsAdult())
			: await trendingAnimeTmdb(page, mode, filters);
		// A film with a show of its own is in that show's Specials tab instead (showFilms.ts).
		if (browseGroupsFilms()) {
			await showKeysReady();
			noteShows(data.filter((r) => r.kind !== 'Movie').map((r) => r.title));
			data = data.filter((r) => r.kind !== 'Movie' || !filmHasShow(r.title));
		}
	}
	else if (category === 'movies') data = await trendingTmdb('movie', page, mode, region, filters);
	else if (category === 'tv') data = await trendingTmdb('tv', page, mode, region, filters);
	else data = [];
	// Each title once (a repeat stopped Browse with a page error, 2026-12-06).
	const seen = new Set<string>();
	return data.filter((one) => !seen.has(one.key) && Boolean(seen.add(one.key)));
}

/**
 * What to show someone who hasn't typed anything yet.
 *
 * Search only helps when you already know the name of the thing you want.
 * Browsing is for the other half of the problem — finding something you've
 * never heard of — so the page opens on whole shelves of it, and each one
 * keeps going for as long as you keep asking.
 */
export function warmBrowseCache(): void {
	browseShelves(undefined, 'trending', getWatchRegion()).catch(() => {});
	trendingPeopleTmdb().catch(() => {});
}

const INITIAL_PAGES = 3;

export async function browseShelves(only?: string, mode: BrowseMode = 'trending', region?: string, filters?: BrowseFilters, hidden?: ReadonlySet<string>): Promise<Shelf[]> {
	const wanted = (only
		? BROWSE_CATEGORIES.filter((one) => one === only)
		: [...BROWSE_CATEGORIES]).filter((key) => !hidden?.has(key));

	const hasNarrowingFilter = filters && (filters.yearFrom || filters.yearTo || filters.genre || filters.genres?.length || filters.excludeGenres?.length || filters.animeGenres?.length || filters.animeExcludeGenres?.length || filters.tags?.length || filters.excludeTags?.length);
	const pageCount = hasNarrowingFilter ? 1 : INITIAL_PAGES;

	// A shelf whose site is slow (AniList locks out for a minute when asked too often) is left off
	// after 8 s rather than holding the whole page: Browse "loaded forever" on a phone, 2026-11-08.
	// Its pages carry on and are kept (browseCache), so it's there the next time.
	const SHELF_WAIT_MS = 8000;
	const filled = await Promise.all(
		wanted.map(async (key) => {
			const asked = Promise.all(Array.from({ length: pageCount }, (_, i) => browsePage(key, mode, i + 1, region, filters)));
			asked.catch(() => {});
			const pages = await Promise.race([asked, new Promise<SearchResult[][]>((resolve) => setTimeout(() => resolve([]), SHELF_WAIT_MS))]);
			const seen = new Set<string>();
			const results = pages.flat().filter((r) => {
				if (seen.has(r.key)) return false;
				seen.add(r.key);
				return true;
			});
			return { key, label: LABELS[key][mode], results, page: pageCount };
		})
	);

	return filled.filter((shelf) => shelf.results.length > 0);
}
