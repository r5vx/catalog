import { keepAtMost } from '$lib/server/keepAtMost';
import { noteNoAnswer } from '$lib/server/noAnswer';
import { keepBounded } from '$lib/server/boundedCache';
import { releaseParts, seriesHit, type SeriesHit } from '../../release';
import { env } from '$env/dynamic/private';
import { readSettings } from '../settings';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { tmdbSeasonOf } from '../episodeOrder';
import { plainText, fameScore, normalizeTitle, type SearchResult } from './types';

const BASE = 'https://api.themoviedb.org/3';
const IMAGE = 'https://image.tmdb.org/t/p/w342';

const ANIMATION_GENRE_ID = 16;

/**
 * How well known a TMDB title is.
 *
 * Its `popularity` field is a rolling "trending this week" score, NOT fame —
 * which is how a 1987 TV show came out above the 2012 "21 Jump Street" film.
 * `vote_count` is the honest measure: the film has thousands of ratings, the
 * old show has a handful, and that doesn't change week to week.
 *
 * Popularity still gets a small say, so a film released last week that nobody
 * has rated yet doesn't vanish.
 */
function scaleFame(votes: number, trending: number): number {
	const byVotes = fameScore(votes, 50, 20_000);
	const byTrend = fameScore(trending, 1, 500) * 0.6;

	return Math.max(byVotes, byTrend);
}

/** The Settings page is the normal place for this; the env var is a fallback. */
const tmdbKey = () => (readSettings().tmdbApiKey || env.TMDB_API_KEY || '').trim();

export const hasTmdbKey = () => Boolean(tmdbKey());

/**
 * TMDB hands out two different credentials and doesn't make it obvious which
 * is which. Both work here:
 *
 *   "API Key"                  — 32 hex characters, goes in the query string
 *   "API Read Access Token"    — a long token starting `eyJ`, goes in a header
 *
 * Paste whichever one you have and this figures it out.
 *
 * And at most 10 s to answer. Without a limit a stalled answer from TMDB was waited for
 * up to five minutes (Node's own limit), and Browse, which waits for its shelves, stayed loading
 * with the bar at the top stuck (a friend's Catalog, 2026-11-14). Every TMDB ask comes through here.
 */
function authorize(url: URL, key: string): RequestInit {
	const signal = AbortSignal.timeout(10_000);
	if (key.startsWith('eyJ')) {
		return { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal };
	}

	url.searchParams.set('api_key', key);
	return { headers: { Accept: 'application/json' }, signal };
}

/**
 * Asks TMDB, and when it says "too many at once" (429; it takes about 50 a second) waits as long as it says, a
 * second or so if it doesn't, and asks again, for as long as `init`'s time limit lasts. Turned away counted as
 * "no answer": a franchise opened after Clear came up without most of its titles (2026-12-14).
 */
export async function askTmdb(url: URL, init: RequestInit): Promise<Response> {
	for (let tries = 1; ; tries++) {
		const response = await fetch(url, init);
		if (response.status !== 429 || tries === 6) return response;
		await response.body?.cancel().catch(() => {});
		const seconds = Math.min(5, Number(response.headers.get('retry-after')) || 1);
		// (Spread out, or they'd all come back at the same moment.)
		await new Promise((done) => setTimeout(done, seconds * 1000 + Math.random() * 1000));
	}
}

/** A plain TMDB GET, or null without a key or on any failure. A show's episodes count from 1 in each season (countFromOne). */
export async function tmdbGet<T>(path: string, params: Record<string, string> = {}): Promise<T | null> {
	const found = await tmdbFind<T>(path, params);
	return found === 'missing' ? null : found;
}

/** The same, telling "TMDB has no such title" ('missing') from no answer this time (null): offline, busy, too slow. */
export async function tmdbFind<T>(path: string, params: Record<string, string> = {}): Promise<T | 'missing' | null> {
	const key = tmdbKey();
	if (!key) return null;
	const url = new URL(`${BASE}${path}`);
	for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
	const text = await askedOnce(url, authorize(url, key));
	if (text === null || text === 'missing') return text;
	try {
		const data = JSON.parse(text) as T;
		await countFromOne(path, data);
		return data;
	} catch {
		return null;
	}
}

/**
 * TMDB's answers of the last minute, as they came in (the newest 60). Opening a show asks for the same seasons
 * from up to eight places at once (its air dates, each source's episodes, the ratings): Midsomer Murders took
 * 56 asks where 29 do. Kept as text, so each place has its own copy to change.
 */
const lastMinute = new Map<string, Promise<string | null>>();

/** The answer's text, 'missing' for a 404, null when it didn't come (not kept: the next one asks again). */
function askedOnce(url: URL, init: RequestInit): Promise<string | null> {
	const known = lastMinute.get(url.href);
	if (known) return known;
	const work = (async () => {
		try {
			const response = await askTmdb(url, init);
			if (response.status === 404) return 'missing';
			if (response.ok) return await response.text();
		} catch {
			// No answer, as below.
		}
		noteNoAnswer('TMDB');
		return null;
	})();
	lastMinute.set(url.href, work);
	keepAtMost(lastMinute, 60);
	const forget = () => {
		if (lastMinute.get(url.href) === work) lastMinute.delete(url.href);
	};
	void work.then((text) => (text === null ? forget() : setTimeout(forget, 60_000).unref?.()));
	return work;
}

/**
 * TMDB numbers a few shows straight through all their seasons: Naruto's season 2 starts at episode 53, One
 * Piece's season 21 at 892. Every other list Catalog has (Showbox's, the other sources', the player's)
 * counts from 1 in each season, so TMDB's answers are made to as well, here where they come in. Looked for
 * as episode 1, Naruto's season 2 wasn't found at all: without Showbox, One Piece stopped at season 9 and
 * Naruto Shippūden after 32 of its 500 (2026-12-13). TMDB's own number is kept as `own_number`.
 */
type Numbered = { episode_number: number; own_number?: number };
type Counted = { season_number: number; episode_count: number };

const before = (seasons: Counted[], season: number) =>
	seasons.filter((s) => s.season_number > 0 && s.season_number < season).reduce((n, s) => n + (s.episode_count || 0), 0);

async function countFromOne(path: string, data: unknown): Promise<void> {
	const season = path.match(/^\/tv\/(\d+)\/season\/([1-9]\d*)$/);
	if (season) {
		const episodes = (data as { episodes?: Numbered[] }).episodes ?? [];
		const first = Math.min(...episodes.map((e) => e.episode_number));
		if (!(first > 1) || !Number.isFinite(first)) return;
		// (Not a season whose first few are only missing: it has to go on from the one before.)
		const show = await tmdbGet<{ seasons?: Counted[] }>(`/tv/${season[1]}`);
		// (Can't be told just now: no answer, rather than one that's kept with the wrong numbers.)
		if (!show) throw new Error('not now');
		if (Math.abs(before(show.seasons ?? [], Number(season[2])) + 1 - first) > 3) return;
		for (const e of episodes) {
			e.own_number = e.episode_number;
			e.episode_number -= first - 1;
		}
		return;
	}
	if (!/^\/tv\/\d+$/.test(path)) return;
	const show = data as { seasons?: Counted[]; last_episode_to_air?: (Numbered & { season_number: number }) | null; next_episode_to_air?: (Numbered & { season_number: number }) | null };
	for (const e of [show.last_episode_to_air, show.next_episode_to_air]) {
		const its = show.seasons?.find((s) => s.season_number === e?.season_number);
		const earlier = before(show.seasons ?? [], e?.season_number ?? 0);
		if (!e || !its || !earlier || e.episode_number <= its.episode_count || e.episode_number <= earlier) continue;
		e.own_number = e.episode_number;
		e.episode_number -= earlier;
	}
}

export type TmdbItem = {
	id: number;
	media_type: 'movie' | 'tv' | 'person';
	title?: string;
	name?: string;
	original_title?: string;
	original_name?: string;
	release_date?: string;
	first_air_date?: string;
	poster_path?: string | null;
	overview?: string | null;
	popularity?: number;
	vote_count?: number;
	vote_average?: number;
	original_language?: string;
	genre_ids?: number[];
};

const yearOf = (date?: string) => {
	const year = Number((date ?? '').slice(0, 4));
	return Number.isFinite(year) && year > 1800 ? year : null;
};

/**
 * Japanese + animated is our anime test. It catches the big cases correctly and
 * when it's wrong you can change the category on the entry in one click.
 */
function categorize(item: TmdbItem): { slug: 'anime' | 'movies' | 'tv'; confident: boolean } {
	const animated = item.genre_ids?.includes(ANIMATION_GENRE_ID) ?? false;
	const japanese = item.original_language === 'ja';

	if (animated && japanese) return { slug: 'anime', confident: true };

	// Animated but not Japanese, or Japanese but not animated: probably right,
	// but worth a glance.
	const slug = item.media_type === 'movie' ? 'movies' : 'tv';
	return { slug, confident: !(animated || japanese) };
}

/**
 * Ask TMDB whether a key actually works, so a typo gets caught when you paste
 * it rather than silently returning no results forever.
 */
export async function verifyTmdbKey(key: string): Promise<{ ok: boolean; message: string }> {
	try {
		const url = new URL(`${BASE}/configuration`);
		const init = authorize(url, key.trim());

		const response = await fetch(url, init);

		if (response.ok) {
			const kind = key.trim().startsWith('eyJ') ? 'Read Access Token' : 'API key';
			return { ok: true, message: `That ${kind} works. Movie and TV search is on.` };
		}

		if (response.status === 401) {
			return {
				ok: false,
				message:
					'TMDB rejected that. Copy either the "API Key" or the "API Read Access Token" from your TMDB API settings — both work, but check for stray spaces.'
			};
		}

		return { ok: false, message: `TMDB returned ${response.status}.` };
	} catch {
		return { ok: false, message: "Couldn't reach TMDB. Check your internet connection." };
	}
}

/**
 * TMDB's search doesn't normalise punctuation, so "wall-e" finds nothing at all
 * — the real title is "WALL·E", with a middle dot. When a search comes back
 * empty we retry with the obvious punctuation variants before giving up.
 */
function punctuationVariants(query: string): string[] {
	if (!/[\s\-_]/.test(query)) return [];

	return [
		query.replace(/[\s\-_]+/g, '·'), // wall-e -> wall·e
		query.replace(/[\s\-_]+/g, ''), //        wall-e -> walle
		query.replace(/[\s\-_]+/g, ' ') //        wall-e -> wall e
	];
}

/**
 * TMDB treats "and" and "&" as different words: "drake and josh" finds only a
 * spin-off film, "drake & josh" finds the series. Neither form returns nothing,
 * so we can't wait for an empty result — both are always searched and merged.
 */
const PHONETIC_SWAPS: [string, string][] = [
	['aw', 'au'], ['au', 'aw'], ['ee', 'ea'], ['ea', 'ee'],
	['oo', 'ou'], ['ou', 'oo'], ['ei', 'ie'], ['ie', 'ei'],
	['ck', 'k'], ['k', 'ck'], ['ph', 'f'], ['f', 'ph'],
];

function phoneticVariant(query: string): string | null {
	if (query.length < 4) return null;
	for (const [from, to] of PHONETIC_SWAPS) {
		if (query.includes(from)) return query.replace(from, to);
	}
	return null;
}

function conjunctionVariant(query: string): string | null {
	// Word boundaries matter: without them "WandaVision" becomes "W&aVision".
	if (/\band\b/i.test(query)) return query.replace(/\band\b/gi, '&');
	if (query.includes('&')) return query.replace(/&/g, 'and');
	return null;
}

/**
 * Placeholder records: no votes and no release date. TMDB carries a few of
 * these per popular title, and an exact name match on one of them would
 * otherwise outrank the real series.
 */
const isPlaceholder = (item: TmdbItem) =>
	!item.vote_count && !(item.release_date || item.first_air_date);

/**
 * What TMDB answered to a search, kept ten minutes: going back a letter is then instant, and the
 * first three letters (asked for slips) aren't asked again with every letter typed after them.
 */
const searchAnswers = new Map<string, { at: number; items: Promise<TmdbItem[]> }>();
const SEARCH_KEPT = 10 * 60_000;

/** One question to TMDB's search. Nothing when it didn't answer, so one failure never loses the rest. */
function askSearch(where: 'multi' | 'movie' | 'tv', query: string, key: string, year: number | null = null): Promise<TmdbItem[]> {
	const url = new URL(`${BASE}/search/${where}`);
	url.searchParams.set('query', query);
	url.searchParams.set('include_adult', 'false');
	if (year) url.searchParams.set(where === 'movie' ? 'year' : 'first_air_date_year', String(year));

	const asked = url.toString(); // (before the key goes in)
	const kept = searchAnswers.get(asked);
	if (kept && Date.now() - kept.at < SEARCH_KEPT) return kept.items;

	const items = askTmdb(url, authorize(url, key))
		.then(async (response) => {
			if (!response.ok) throw new Error(`TMDB ${response.status}`);
			return ((await response.json()) as { results?: TmdbItem[] }).results ?? [];
		})
		.catch(() => {
			searchAnswers.delete(asked);
			return [];
		});
	keepBounded(searchAnswers, asked, { at: Date.now(), items }, 400);
	return items;
}

async function fetchTmdb(query: string, key: string): Promise<TmdbItem[]> {
	return (await askSearch('multi', query, key)).filter((item) => item.media_type !== 'person');
}

/** Films and shows asked for apart: TMDB's mixed search gives only twenty, people included. */
async function fetchTmdbTyped(query: string, key: string, year: number | null = null): Promise<TmdbItem[]> {
	const [films, shows] = await Promise.all([askSearch('movie', query, key, year), askSearch('tv', query, key, year)]);
	return [
		...films.map((item) => ({ ...item, media_type: 'movie' as const })),
		...shows.map((item) => ({ ...item, media_type: 'tv' as const }))
	];
}

/** The first of several spellings that finds something, in their order, all asked at once. */
async function firstFound(spellings: string[], ask: (spelling: string) => Promise<TmdbItem[]>): Promise<TmdbItem[]> {
	const answers = await Promise.all(spellings.map(ask));
	return answers.find((items) => items.length > 0) ?? [];
}

/** How much longer guesses at another spelling get once what was typed has been found. */
const GUESS_WAIT = 200;

export async function searchTmdb(query: string, fuzzy = false, year: number | null = null): Promise<SearchResult[]> {
	const key = tmdbKey();
	if (!key) return [];

	try {
		const byId = new Map<string, TmdbItem>();
		const collect = (items: TmdbItem[]) => {
			for (const item of items) byId.set(`${item.media_type}:${item.id}`, item);
		};

		const swapped = conjunctionVariant(query);
		const phonetic = fuzzy ? phoneticVariant(query) : null;
		const noSpaces = /\s/.test(query) ? query.replace(/\s+/g, '') : null;
		const prefix = !(/\s/.test(query)) && query.length >= 4 ? query.slice(0, 3) : null;
		// What was typed, every way it counts…
		const typed = Promise.all([
			fetchTmdb(query, key),
			fetchTmdbTyped(query, key, year),
			year ? fetchTmdbTyped(query, key, null) : [],
			swapped ? fetchTmdb(swapped, key) : []
		]);
		// …and guesses, in case it was a slip.
		const guesses = Promise.all([
			phonetic ? fetchTmdb(phonetic, key) : [],
			noSpaces ? fetchTmdb(noSpaces, key) : [],
			prefix ? fetchTmdbTyped(prefix, key, year) : []
		]);
		for (const batch of await typed) collect(batch);
		// A slow guess never holds up what was found (it's kept, so it's there for the next letter).
		const late = byId.size ? new Promise<TmdbItem[][]>((resolve) => setTimeout(() => resolve([]), GUESS_WAIT)) : guesses;
		for (const batch of await Promise.race([guesses, late])) collect(batch);

		// Still nothing (or no exact-year hit yet)? Try hyphen/punctuation variants (e.g. "spiderman" -> "spider-man").
		const hasYearHit = year ? [...byId.values()].some((i) => yearOf(i.release_date ?? i.first_air_date) === year) : true;
		if (byId.size === 0 || (year && !hasYearHit)) {
			collect(await firstFound(punctuationVariants(query), (variant) => (year ? fetchTmdbTyped(variant, key, year) : fetchTmdb(variant, key))));
		}

		if (fuzzy) {
			// Compound word with no spaces? Try splitting it.
			if (byId.size === 0 && !/\s/.test(query) && query.length > 6) {
				const splits = Array.from({ length: Math.min(12, query.length - 5) }, (_, i) => `${query.slice(0, i + 3)} ${query.slice(i + 3)}`);
				collect(await firstFound(splits, (split) => fetchTmdb(split, key)));
			}

			// Misspelled words? Try dropping each word and searching the rest.
			if (byId.size === 0 && query.includes(' ')) {
				const words = query.split(/\s+/).slice(0, 10);
				const partials = words.map((_, i) => words.filter((_, j) => j !== i).join(' ')).filter((partial) => partial.length >= 3);
				collect(await firstFound(partials, (partial) => fetchTmdb(partial, key)));
			}
		}

		const results = [...byId.values()].filter((item) => !isPlaceholder(item));

		// Everything TMDB returned is handed back, NOT just the first handful.
		// "X-Men" (2000) comes back 14th in their ordering, so trimming here
		// threw the film away before it could ever be ranked.
		return results.map(toResult);
	} catch {
		return [];
	}
}

/** One TMDB record in the shape the rest of the app uses. */
export function toResult(item: TmdbItem): SearchResult {
	const title = item.title ?? item.name ?? 'Untitled';
	const original = item.original_title ?? item.original_name ?? null;
	const { slug, confident } = categorize(item);

	return {
		key: `tmdb:${item.media_type}:${item.id}`,
		source: 'tmdb',
		sourceId: `${item.media_type}:${item.id}`,
		title,
		altTitle: original && original !== title ? original : null,
		year: yearOf(item.release_date ?? item.first_air_date),
		posterUrl: item.poster_path ? `${IMAGE}${item.poster_path}` : null,
		overview: plainText(item.overview),
		categorySlug: slug,
		confident,
		kind: slug === 'anime' ? 'Anime' : (item.media_type === 'movie' ? 'Movie' : 'TV'),
		episodesTotal: null,
		runtimeMinutes: null,
		externalRating: item.vote_average ? item.vote_average : null,
		externalVotes: item.vote_count ?? null,
		popularity: scaleFame(item.vote_count ?? 0, item.popularity ?? 0),
		unreleased: (item.release_date ?? item.first_air_date ?? '') > new Date().toISOString().slice(0, 10)
	};
}

/**
 * What everyone else is watching this week.
 *
 * The browse page needs something to show before you've typed anything —
 * searching only helps when you already know what you're looking for, and the
 * point of that page is finding something you don't.
 */
export type BrowseMode = 'trending' | 'popular';

export type BrowseSort = 'vote_count' | 'vote_average' | 'popularity' | 'release_date_desc' | 'release_date_asc';

export interface BrowseFilters {
	yearFrom?: number;
	yearTo?: number;
	sort?: BrowseSort;
	genre?: number;
	genres?: number[];
	excludeGenres?: number[];
	/** Anime tab: AniList genre names and descriptive tags (Isekai, Time Skip, ...). */
	animeGenres?: string[];
	animeExcludeGenres?: string[];
	tags?: string[];
	excludeTags?: string[];
}

const TV_GENRE_IDS = new Set([10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10763, 10764, 10765, 10766, 10767, 10768, 37]);

/** TV's own genre numbers go straight to TMDB; older film-style numbers still map (keywords included). */
function applySeriesGenreFilters(url: URL, includeIds: number[], excludeIds: number[]): void {
	const withGenres = new Set<string>();
	const withoutGenres = new Set<string>((url.searchParams.get('without_genres') ?? '').split(',').filter(Boolean));
	const withKeywords: string[] = [];
	const withoutKeywords: string[] = [];
	for (const id of includeIds) {
		if (TV_GENRE_IDS.has(id)) {
			withGenres.add(String(id));
			continue;
		}
		const mapped = SERIES_GENRE[id];
		if (!mapped) {
			withGenres.add(String(id));
			continue;
		}
		if (mapped.genre) withGenres.add(mapped.genre);
		if (mapped.keyword) withKeywords.push(mapped.keyword);
		for (const g of (mapped.without ?? '').split(',').filter(Boolean)) withoutGenres.add(g);
	}
	for (const id of excludeIds) {
		if (TV_GENRE_IDS.has(id)) {
			withoutGenres.add(String(id));
			continue;
		}
		const mapped = SERIES_GENRE[id];
		if (!mapped) {
			withoutGenres.add(String(id));
			continue;
		}
		if (mapped.genre) withoutGenres.add(mapped.genre);
		if (mapped.keyword) withoutKeywords.push(mapped.keyword);
	}
	if (withGenres.size) url.searchParams.set('with_genres', [...withGenres].join(','));
	if (withKeywords.length) url.searchParams.set('with_keywords', withKeywords.join(','));
	if (withoutGenres.size) url.searchParams.set('without_genres', [...withoutGenres].join(','));
	if (withoutKeywords.length) url.searchParams.set('without_keywords', withoutKeywords.join(','));
}

/** Throws when TMDB doesn't answer, so a list that's really empty can be told from one that didn't come. */
export async function trendingTmdb(
	kind: 'movie' | 'tv',
	page = 1,
	mode: BrowseMode = 'trending',
	region?: string,
	filters?: BrowseFilters
): Promise<SearchResult[]> {
	const key = tmdbKey();
	if (!key) return [];

	const hasFilters = filters && (filters.yearFrom || filters.yearTo || filters.sort || filters.genre || filters.genres?.length || filters.excludeGenres?.length || filters.animeGenres?.length || filters.animeExcludeGenres?.length || filters.tags?.length || filters.excludeTags?.length);
	const useDiscover = mode === 'popular' || hasFilters;

	const url = useDiscover
		? new URL(`${BASE}/discover/${kind}`)
		: new URL(`${BASE}/trending/${kind}/week`);

	if (useDiscover) {
		const sortMap: Record<BrowseSort, string> = {
			vote_count: 'vote_count.desc',
			vote_average: 'vote_average.desc',
			popularity: 'popularity.desc',
			release_date_desc: kind === 'movie' ? 'primary_release_date.desc' : 'first_air_date.desc',
			release_date_asc: kind === 'movie' ? 'primary_release_date.asc' : 'first_air_date.asc'
		};
		const sortBy = filters?.sort ? sortMap[filters.sort] : 'vote_count.desc';
		url.searchParams.set('sort_by', sortBy);
		url.searchParams.set('include_adult', 'false');

		if (filters?.sort === 'vote_average') {
			url.searchParams.set('vote_count.gte', filters?.genre ? '100' : '500');
		} else if (filters?.sort === 'release_date_desc' || filters?.sort === 'release_date_asc') {
			url.searchParams.set('vote_count.gte', '5');
		} else if (filters?.sort === 'popularity') {
			url.searchParams.set('vote_count.gte', filters?.genre ? '50' : '150');
		} else if (!filters?.sort || filters.sort === 'vote_count') {
			url.searchParams.set('vote_count.gte', filters?.genre ? '50' : '300');
		}

		if (!hasFilters || !filters?.sort || filters.sort === 'release_date_desc' || filters.sort === 'release_date_asc' || filters.sort === 'popularity') {
			url.searchParams.set('with_original_language', 'en|ja|ko|fr|es|de|it|pt|hi|zh');
		}

		const includeIds = [...new Set([...(filters?.genre ? [filters.genre] : []), ...(filters?.genres ?? [])])];
		if (kind === 'tv') {
			applySeriesGenreFilters(url, includeIds, filters?.excludeGenres ?? []);
		} else {
			if (includeIds.length) url.searchParams.set('with_genres', includeIds.map(String).join(','));
			if (filters?.excludeGenres?.length) {
				const existing = (url.searchParams.get('without_genres') ?? '').split(',').filter(Boolean);
				const mapped = filters.excludeGenres.map(String);
				url.searchParams.set('without_genres', [...new Set([...existing, ...mapped])].join(','));
			}
		}

		if (filters?.yearFrom) {
			const dateKey = kind === 'movie' ? 'primary_release_date.gte' : 'first_air_date.gte';
			url.searchParams.set(dateKey, `${filters.yearFrom}-01-01`);
		}
		if (filters?.yearTo) {
			const dateKey = kind === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte';
			url.searchParams.set(dateKey, `${filters.yearTo}-12-31`);
		}

		if (filters?.sort === 'release_date_desc' && !filters?.yearTo) {
			const dateKey = kind === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte';
			url.searchParams.set(dateKey, new Date().toISOString().slice(0, 10));
		}

		// "Trending now" without a genre or explicit date/rating sort stays recent (last year for
		// films, last 60 days for series). Picking a genre (e.g. Western) or Oldest/Newest/Highest
		// rated searches across all time so niche genres aren't emptied out.
		const keepRecent =
			mode === 'trending' &&
			!filters?.genre &&
			!filters?.yearFrom &&
			!filters?.yearTo &&
			!filters?.sort;
		if (keepRecent) {
			const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
			if (kind === 'movie') {
				url.searchParams.set('primary_release_date.gte', daysAgo(365));
				url.searchParams.set('primary_release_date.lte', daysAgo(0));
			} else url.searchParams.set('air_date.gte', daysAgo(60));
			url.searchParams.set('vote_count.gte', kind === 'movie' ? '50' : '100');
		}
	}

	if (region && !useDiscover) {
		url.searchParams.set('region', region);
	}

	url.searchParams.set('page', String(page));

	const response = await askTmdb(url, authorize(url, key));
	if (!response.ok) throw new Error(`TMDB answered ${response.status}`);

	const payload = (await response.json()) as { results?: TmdbItem[] };

	const today = new Date().toISOString().slice(0, 10);
	return (payload.results ?? [])
		.map((item) => ({ ...item, media_type: item.media_type ?? kind }))
		.filter((item) => !isPlaceholder(item))
		.filter((item) => {
			const d = item.release_date ?? item.first_air_date ?? '';
			return !d || d <= today;
		})
		.filter((item) => {
			if (useDiscover) return true;
			return (item.vote_count ?? 0) >= 50;
		})
		.map(toResult)
		.filter((r) => r.categorySlug !== 'anime');
}

/** Ecchi, etchi, hentai, hentai adaptation, softcore, erotic, animated porn (also left out of More like this). */
export const ADULT_TOPICS = [195669, 285672, 198385, 384581, 155477, 256466, 378816];
const NOT_FOR_BROWSING = ADULT_TOPICS.join('|');
/** Browse's 18+ switch (only active when 18+ filtering is allowed in Settings → Personalization). */
export const browseShowsAdult = () => {
	const s = readSettings();
	return s.allowAdultFilter === '1' && s.browseAdult === '1';
};
const KIDS_SERIES = '10762';

/**
 * A film genre as TMDB numbers it for series (they differ), or keywords where series have none.
 * Thriller: "thriller" or "psychological thriller" (Breaking Bad, Squid Game, Dark, Mr. Robot);
 * History: "historical" or "historical fiction" (Peaky Blinders, Vikings, Band of Brothers).
 *
 * TMDB's series genres are broader: "Sci-Fi & Fantasy" (10765)
 * holds Game of Thrones, Lucifer and The Walking Dead, so TV Sci-Fi showed those first (owner,
 * 2026-11-15). Where a series genre is that broad, TMDB's keywords narrow it: both must match.
 * Keyword ids checked against TMDB's /search/keyword and the results looked at, 2026-11-15.
 */
const SCI_FI_WORDS = '281358|9882|3801|4379|9951|4565|310|298517|12190|14544|252937|10854'; // science fiction, space, space travel, time travel, alien, dystopia, AI, science fantasy, cyberpunk, robot, spaceship, time loop
const FANTASY_WORDS = '293198|2343|12554|298506|6152'; // fantasy, magic, dragon, historical fantasy, supernatural
const SERIES_GENRE: Record<number, { genre?: string; keyword?: string; without?: string }> = {
	28: { genre: '10759' }, 12: { genre: '10759' },
	878: { genre: '10765', keyword: SCI_FI_WORDS }, 14: { genre: '10765', keyword: FANTASY_WORDS },
	35: { genre: '35' }, 18: { genre: '18' }, 9648: { genre: '9648' }, 80: { genre: '80' },
	10751: { genre: '10751' }, 99: { genre: '99' }, 37: { genre: '37' },
	10752: { genre: '10768', keyword: '273967|1956|2504' }, // war, world war ii, world war i (10768 alone is "War & Politics": Homeland, Designated Survivor)
	16: { genre: '16' },
	10749: { keyword: '9840', without: '80,16,10762' }, // (not crime, cartoons or children's: Better Call Saul, Miraculous)
	27: { keyword: '315058|12339|3358|12377|162846' }, // horror, slasher, haunted house, zombie, ghost
	53: { keyword: '316362|12565' }, 36: { keyword: '15126|12995|192772' }
};

/**
 * A film genre as series discover parameters (`anime`: with Animation too), or null when series
 * have none. `without`: the genres already left out, kept along with the genre's own.
 */
function seriesGenreParams(genre: number, anime = false, without = ''): Record<string, string> | null {
	const asSeries = SERIES_GENRE[genre];
	if (!asSeries) return null;
	const out: Record<string, string> = {};
	const genres = [anime ? '16' : '', asSeries.genre && asSeries.genre !== '16' ? asSeries.genre : ''].filter(Boolean).join(',');
	if (genres) out.with_genres = genres;
	if (asSeries.keyword) out.with_keywords = asSeries.keyword;
	// (Anime is animation: never left out there.)
	const leftOut = [...new Set([...without.split(','), ...(asSeries.without ?? '').split(',')].filter((g) => g && !(anime && g === '16')))];
	if (leftOut.length) out.without_genres = leftOut.join(',');
	return out;
}

/**
 * What Random gave lately, never given again soon (owner, 2026-11-16: a friend rolling fast got
 * Frieren three times). The last 60 picks, any kind.
 */
const recentPicks: string[] = [];
function notedPick(pick: SearchResult | null): SearchResult | null {
	if (pick) {
		recentPicks.push(pick.key);
		if (recentPicks.length > 60) recentPicks.shift();
	}
	return pick;
}
const pickedLately = (one: SearchResult) => recentPicks.includes(one.key);
/** How many pages a Random search has, by its parameters. */
const normalPages = new Map<string, number>();

/** How many pages each "really random" search has (TMDB says on the first one), kept a day. */
const deepPages = new Map<string, { pages: number; at: number }>();

/**
 * "Really random" (the Random window's switch, owner 2026-11-15; films and series too since the
 * same evening): anything TMDB has with a poster and a few votes, from any of its pages rather
 * than the popular first ones. Anime: any Japanese animation, series or film (three in ten).
 * Still never adult, children's, news, reality or talk shows.
 */
async function deepPick(kind: 'movies' | 'tv' | 'anime', genre: number | undefined, skip: Set<string>): Promise<SearchResult | null> {
	const asMovie = kind === 'movies' || (kind === 'anime' && Math.random() < 0.3);
	const params: Record<string, string> = {
		sort_by: 'popularity.desc',
		include_adult: 'false',
		without_keywords: NOT_FOR_BROWSING
	};
	if (kind === 'anime') {
		params.with_original_language = 'ja';
		params['vote_count.gte'] = '5';
		params.with_genres = asMovie && genre ? `16,${genre}` : '16';
		if (!asMovie) {
			params.without_genres = KIDS_SERIES;
			if (genre) Object.assign(params, seriesGenreParams(genre, true, params.without_genres) ?? {});
		}
	} else if (kind === 'movies') {
		// (Enough votes that it's a real film someone has seen, not a home video.)
		params['vote_count.gte'] = '40';
		params.without_genres = '99,10770';
		if (genre) params.with_genres = String(genre);
	} else {
		params['vote_count.gte'] = '25';
		params.without_genres = '16,99,10762,10763,10764,10766,10767';
		if (genre) {
			if (TV_GENRE_IDS.has(genre)) params.with_genres = String(genre);
			else Object.assign(params, seriesGenreParams(genre, false, params.without_genres) ?? { with_genres: String(genre) });
		}
	}
	const path = asMovie ? '/discover/movie' : '/discover/tv';
	const known = `${path}|${JSON.stringify(params)}`;
	let pages = deepPages.get(known);
	if (!pages || Date.now() - pages.at > 86_400_000) {
		const first = await tmdbGet<{ total_pages?: number }>(path, { ...params, page: '1' });
		if (!first) return null;
		// (TMDB answers no page past 500.)
		pages = { pages: Math.max(1, Math.min(500, first.total_pages ?? 1)), at: Date.now() };
		deepPages.set(known, pages);
	}
	for (let tries = 0; tries < 3; tries++) {
		const page = 1 + Math.floor(Math.random() * pages.pages);
		const answer = await tmdbGet<{ results?: TmdbItem[] }>(path, { ...params, page: String(page) });
		const all = (answer?.results ?? []).filter((item) => item.poster_path).map((item) => toResult({ ...item, media_type: asMovie ? 'movie' : 'tv' }));
		const fresh = all.filter((one) => !skip.has(one.key) && !skip.has(`tmdb:${one.sourceId}`) && !pickedLately(one));
		if (fresh.length) return notedPick(fresh[Math.floor(Math.random() * fresh.length)]);
	}
	return null;
}

/**
 * One random title for the Random window. Only from what many people have rated, a random page of TMDB's
 * most popular, so it's something the sources will have, not a 1920s film nobody streams; `deep`: really
 * random (above). `skip`: library keys left out (empty when the window's "Leave out my library" is off).
 */
export async function randomPick(kind: 'movies' | 'tv' | 'anime', genre: number | undefined, skip: Set<string>, deep = false): Promise<SearchResult | null> {
	if (!tmdbKey()) return null;
	if (deep) return deepPick(kind, genre, skip);
	const asMovie = kind === 'movies';
	const params: Record<string, string> = {
		sort_by: 'popularity.desc',
		include_adult: 'false',
		without_keywords: NOT_FOR_BROWSING
	};
	// (Pages of 20, most popular first, each page as likely as another: wide enough that the same
	// few hits don't keep coming back.)
	let pages = 20;
	if (kind === 'movies') {
		params['vote_count.gte'] = '1000';
		pages = 25;
		if (genre) params.with_genres = String(genre);
	} else if (kind === 'tv') {
		params['vote_count.gte'] = '300';
		// Not cartoons, children's, news, reality or talk shows.
		params.without_genres = '16,10762,10763,10764,10767';
		if (genre) {
			if (TV_GENRE_IDS.has(genre)) params.with_genres = String(genre);
			else Object.assign(params, seriesGenreParams(genre, false, params.without_genres) ?? { with_genres: String(genre) });
		}
	} else {
		params['vote_count.gte'] = '80';
		params.with_original_language = 'ja';
		params.without_genres = KIDS_SERIES;
		params.with_genres = '16';
		if (genre) Object.assign(params, seriesGenreParams(genre, true, params.without_genres) ?? {});
		pages = 20;
	}
	const path = asMovie ? '/discover/movie' : '/discover/tv';
	// A genre with only a few pages: how many it has, as TMDB said last time (a page past the end
	// used to fall back to page 1, the most popular few, every time).
	const known = `${path}|${JSON.stringify(params)}`;
	let lastPages = normalPages.get(known) ?? pages;
	for (let tries = 0; tries < 3; tries++) {
		const page = 1 + Math.floor(Math.random() * Math.max(1, Math.min(pages, lastPages)));
		const answer = await tmdbGet<{ results?: TmdbItem[]; total_pages?: number }>(path, { ...params, page: String(page) });
		if (answer?.total_pages) normalPages.set(known, answer.total_pages);
		if (!answer?.results?.length) {
			lastPages = Math.max(1, Math.min(lastPages - 1, answer?.total_pages ?? 1));
			continue;
		}
		lastPages = answer.total_pages ?? pages;
		const all = answer.results
			.filter((item) => item.poster_path)
			.map((item) => toResult({ ...item, media_type: asMovie ? 'movie' : 'tv' }));
		const fresh = all.filter((one) => !skip.has(one.key) && !skip.has(`tmdb:${one.sourceId}`) && !pickedLately(one));
		// (Last try: anything not just given, then anything at all.)
		const notLately = all.filter((one) => !pickedLately(one));
		const from = fresh.length ? fresh : tries === 2 ? (notLately.length ? notLately : all) : [];
		if (from.length) return notedPick(from[Math.floor(Math.random() * from.length)]);
	}
	return null;
}

/**
 * Anime for Browse, from TMDB rather than AniList: TMDB has it all (a Japanese, animated title
 * is anime — categorize() above), answers in a tenth of a second and doesn't turn Catalog away
 * after thirty questions a minute, which AniList did, and held up whatever was clicked next.
 *
 * What people are watching is what's airing (an episode in the last two months) and most
 * popular, with films from the last year among them; all time is the most voted. Children's
 * series (Doraemon, decades of it) are left out, and so is anything TMDB marks ecchi, hentai or
 * softcore: "I'm Dating a Dark Summoner" turned up on the TV at home. Searching still finds them.
 */
export async function trendingAnimeTmdb(page = 1, mode: BrowseMode = 'trending', filters?: BrowseFilters): Promise<SearchResult[]> {
	if (!tmdbKey()) return [];
	const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
	const today = daysAgo(0);
	const sortBy = (kind: 'movie' | 'tv') => {
		const date = kind === 'movie' ? 'primary_release_date' : 'first_air_date';
		switch (filters?.sort) {
			case 'vote_average': return 'vote_average.desc';
			case 'popularity': return 'popularity.desc';
			case 'release_date_desc': return `${date}.desc`;
			case 'release_date_asc': return `${date}.asc`;
			case 'vote_count': return 'vote_count.desc';
			default: return mode === 'popular' ? 'vote_count.desc' : 'popularity.desc';
		}
	};
	const common = (kind: 'movie' | 'tv'): Record<string, string> => {
		const date = kind === 'movie' ? 'primary_release_date' : 'first_air_date';
		const params: Record<string, string> = {
			page: String(page),
			with_original_language: 'ja',
			include_adult: 'false',
			sort_by: sortBy(kind),
			// The all-time list goes by most votes, so a lower floor only adds to its end: 5 votes makes
			// it ~5,400 titles instead of ~2,900 (a friend scrolled to its end, 2026-11-14).
			'vote_count.gte': filters?.sort === 'vote_average' ? '200' : filters?.sort?.startsWith('release') ? '5' : filters?.sort === 'popularity' ? '50' : mode === 'popular' && !filters?.sort ? '5' : '20'
		};
		if (!browseShowsAdult()) params.without_keywords = NOT_FOR_BROWSING;
		if (filters?.yearFrom) params[`${date}.gte`] = `${filters.yearFrom}-01-01`;
		params[`${date}.lte`] = filters?.yearTo ? `${filters.yearTo}-12-31` : today;
		return params;
	};

	const series = common('tv');
	series.with_genres = '16';
	series.without_genres = KIDS_SERIES;
	const films = common('movie');
	films.with_genres = '16';
	const includeAnime = [...new Set([...(filters?.genre ? [filters.genre] : []), ...(filters?.genres ?? [])])];
	if (includeAnime.length === 1) {
		films.with_genres = `16,${includeAnime[0]}`;
		Object.assign(series, seriesGenreParams(includeAnime[0], true, series.without_genres) ?? {});
	} else if (includeAnime.length > 1) {
		films.with_genres = ['16', ...includeAnime.map(String)].join(',');
		const tvIds = [...new Set(['16', ...includeAnime.map((id) => SERIES_GENRE[id]?.genre ?? String(id)).filter(Boolean)])];
		series.with_genres = tvIds.join(',');
	}
	if (filters?.excludeGenres?.length) {
		const filmEx = filters.excludeGenres.filter((id) => id !== 16).map(String);
		if (filmEx.length) films.without_genres = [...new Set([...(films.without_genres ?? '').split(',').filter(Boolean), ...filmEx])].join(',');
		const tvEx = filters.excludeGenres.map((id) => SERIES_GENRE[id]?.genre ?? String(id)).filter((g) => g && g !== '16');
		if (tvEx.length) series.without_genres = [...new Set([...series.without_genres.split(',').filter(Boolean), ...tvEx])].join(',');
	}
	// "Trending now" (no explicit sort) stays recent; any chosen sort, including All-time popular,
	// searches the whole catalogue.
	const browsingNow =
		mode === 'trending' &&
		!filters?.yearFrom &&
		!filters?.yearTo &&
		!filters?.sort;
	if (browsingNow) {
		series['air_date.gte'] = daysAgo(60);
		// Known well enough to be what people are watching (Chibi Maruko-chan airs every week too).
		if (Number(series['vote_count.gte']) < 100) series['vote_count.gte'] = '100';
		films['primary_release_date.gte'] = daysAgo(365);
	}
	// A genre series can't be asked for by (no series genre or keyword for it): films only.
	const askSeries = !filters?.genre || Boolean(SERIES_GENRE[filters.genre]);

	const [shows, movies, week] = await Promise.all([
		askSeries ? tmdbGet<{ results?: TmdbItem[] }>('/discover/tv', series) : Promise.resolve(null),
		tmdbGet<{ results?: TmdbItem[] }>('/discover/movie', films),
		browsingNow ? animeTrendingThisWeek() : Promise.resolve([] as TmdbItem[])
	]);
	if (!movies && !(askSeries && shows)) throw new Error('No answer from TMDB');
	// What's trending this week leads the first page; the airing-and-popular list follows (without
	// those), on that page and the next ones.
	if (week.length) {
		const first = new Set(week.map((item) => `${item.media_type}:${item.id}`));
		const notFirst = (items: TmdbItem[] | undefined, kind: 'movie' | 'tv') => (items ?? []).filter((item) => !first.has(`${kind}:${item.id}`));
		if (shows) shows.results = notFirst(shows.results, 'tv');
		if (movies) movies.results = notFirst(movies.results, 'movie');
		if (page === 1) {
			const lead = week.filter((item) => !isPlaceholder(item)).map(toResult).map((r) => ({ ...r, categorySlug: 'anime' as const, kind: r.sourceId.startsWith('movie:') ? 'Movie' : 'Anime', confident: true }));
			const rest = trendingAnimeTmdbRest(shows, movies);
			return [...lead, ...rest];
		}
	}
	return trendingAnimeTmdbRest(shows, movies);
}

/** The airing-and-popular list: three series to a film. */
function trendingAnimeTmdbRest(shows: { results?: TmdbItem[] } | null, movies: { results?: TmdbItem[] } | null): SearchResult[] {
	const asResults = (items: TmdbItem[] | undefined, kind: 'movie' | 'tv') =>
		(items ?? [])
			.map((item) => ({ ...item, media_type: kind }))
			.filter((item) => !isPlaceholder(item))
			.map(toResult)
			.map((r) => ({ ...r, categorySlug: 'anime' as const, kind: kind === 'movie' ? 'Movie' : 'Anime', confident: true }));
	// Three series to a film, as there are about that many more of them.
	const a = asResults(shows?.results, 'tv');
	const b = asResults(movies?.results, 'movie');
	const out: SearchResult[] = [];
	while (a.length || b.length) {
		out.push(...a.splice(0, 3));
		if (b.length) out.push(b.shift()!);
	}
	return out;
}

/**
 * The anime in TMDB's trending lists this week, in their order: new seasons and this season's
 * shows (Black Clover S2, The Apothecary Diaries S3, Fool Night, December 2026), close to AniList's
 * own trending. "Airing and most popular" alone put Detective Conan and Crayon Shin-chan first:
 * decades on air every week give them TMDB's biggest popularity numbers (owner, 2026-12-06).
 * Children's series and, unless Browse's 18+ is on, anything tagged ecchi and the rest are left
 * out, as on the rest of Browse. Kept 3 hours.
 */
let weekKept: { at: number; items: TmdbItem[] } | null = null;
let weekAsking: Promise<TmdbItem[]> | null = null;
const adultChecked = new Map<string, boolean>();

async function animeTrendingThisWeek(): Promise<TmdbItem[]> {
	if (weekKept && Date.now() - weekKept.at < 3 * 60 * 60 * 1000) return filterAdult(weekKept.items);
	weekAsking ??= (async () => {
		const today = new Date().toISOString().slice(0, 10);
		const ask = (kind: 'tv' | 'movie', page: number) =>
			tmdbGet<{ results?: TmdbItem[] }>(`/trending/${kind}/week`, { page: String(page) }).then((answer) =>
				(answer?.results ?? []).map((item) => ({ ...item, media_type: kind }))
			);
		const [tv, film] = await Promise.all([
			Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((page) => ask('tv', page))),
			Promise.all([1, 2, 3].map((page) => ask('movie', page)))
		]);
		const anime = (item: TmdbItem) =>
			item.original_language === 'ja' &&
			Boolean(item.genre_ids?.includes(ANIMATION_GENRE_ID)) &&
			!item.genre_ids?.includes(Number(KIDS_SERIES)) &&
			(item.media_type === 'tv' || (Boolean(item.release_date) && item.release_date! <= today));
		const seen = new Set<string>();
		const pick = (lists: TmdbItem[][]) =>
			lists.flat().filter((item) => {
				const key = `${item.media_type}:${item.id}`;
				if (!anime(item) || seen.has(key)) return false;
				seen.add(key);
				return true;
			});
		const shows = pick(tv).slice(0, 18);
		const films = pick(film).slice(0, 6);
		// Three series to a film, as on the rest of the page.
		const items: TmdbItem[] = [];
		while (shows.length || films.length) {
			items.push(...shows.splice(0, 3));
			if (films.length) items.push(films.shift()!);
		}
		// Each one's topics, once: the trending lists don't say whether it's ecchi.
		await Promise.all(
			items.map(async (item) => {
				const key = `${item.media_type}:${item.id}`;
				if (adultChecked.has(key)) return;
				const answer = await tmdbGet<{ keywords?: { id: number }[]; results?: { id: number }[] }>(`/${item.media_type}/${item.id}/keywords`);
				if (!answer) return;
				const topics = answer.keywords ?? answer.results ?? [];
				adultChecked.set(key, topics.some((topic) => ADULT_TOPICS.includes(topic.id))); keepAtMost(adultChecked);
			})
		);
		if (items.length) weekKept = { at: Date.now(), items };
		return items;
	})().finally(() => (weekAsking = null));
	return filterAdult(await weekAsking);
}

/** Without what Browse hides unless 18+ is on (and anything whose topics couldn't be read). */
function filterAdult(items: TmdbItem[]): TmdbItem[] {
	if (browseShowsAdult()) return items;
	return items.filter((item) => adultChecked.get(`${item.media_type}:${item.id}`) === false);
}

export interface TrendingPerson {
	id: number;
	name: string;
	photo: string | null;
	knownFor: string;
}

/**
 * Who's actually trending: the leads of this week's most-watched films and series, each counted
 * by how high their titles are and how high they're billed. TMDB's own "popular people" list is
 * easily pushed about (actors from two 1998 films at the top), and its "trending people" is
 * mostly adult performers. Worked out twice a day; the last answer shows meanwhile.
 */
let trendingPeople: { list: TrendingPerson[]; at: number } | null = null;
let workingOutPeople: Promise<TrendingPerson[]> | null = null;

export async function trendingPeopleTmdb(): Promise<TrendingPerson[]> {
	if (!tmdbKey()) return [];
	if (!trendingPeople) {
		const kept = getOrderCache('trending-people');
		if (kept) trendingPeople = { list: kept.value as TrendingPerson[], at: kept.at };
	}
	const fresh = trendingPeople && Date.now() - trendingPeople.at < 12 * 60 * 60 * 1000;
	if (!fresh) {
		workingOutPeople ??= workOutTrendingPeople()
			.then((list) => {
				if (list.length) {
					trendingPeople = { list, at: Date.now() };
					saveOrderCache('trending-people', list, Date.now());
				}
				return list;
			})
			.finally(() => (workingOutPeople = null));
	}
	if (trendingPeople?.list.length) return trendingPeople.list;
	return workingOutPeople ?? [];
}

async function workOutTrendingPeople(): Promise<TrendingPerson[]> {
	type Credit = { id: number; name: string; profile_path?: string | null; order?: number; known_for_department?: string };
	type Title = { id: number; title?: string; name?: string; vote_count?: number; adult?: boolean };

	const [films, series] = await Promise.all([
		tmdbGet<{ results?: Title[] }>('/trending/movie/week'),
		tmdbGet<{ results?: Title[] }>('/trending/tv/week')
	]);
	// Real releases only (a vote count), the top twenty of each, in order.
	const titles = [
		...(films?.results ?? []).map((t, rank) => ({ ...t, kind: 'movie', rank })),
		...(series?.results ?? []).map((t, rank) => ({ ...t, kind: 'tv', rank }))
	].filter((t) => !t.adult && (t.vote_count ?? 0) >= 50);

	const people = new Map<number, { person: TrendingPerson; score: number; titles: string[] }>();
	const casts = await Promise.all(
		titles.map((t) =>
			tmdbGet<{ cast?: Credit[] }>(t.kind === 'movie' ? `/movie/${t.id}/credits` : `/tv/${t.id}/aggregate_credits`).then(
				(credits) => ({ t, cast: (credits?.cast ?? []).slice(0, 6) })
			)
		)
	);
	for (const { t, cast } of casts) {
		cast.forEach((c, billed) => {
			if (!c.profile_path || (c.known_for_department && c.known_for_department !== 'Acting')) return;
			const score = (25 - t.rank) * (6 - billed);
			const known = people.get(c.id);
			const name = t.title ?? t.name ?? '';
			if (known) {
				known.score += score;
				if (name && !known.titles.includes(name)) known.titles.push(name);
			} else {
				people.set(c.id, {
					person: { id: c.id, name: c.name, photo: `${IMAGE}${c.profile_path}`, knownFor: '' },
					score,
					titles: name ? [name] : []
				});
			}
		});
	}
	return [...people.values()]
		.sort((a, b) => b.score - a.score)
		.slice(0, 40)
		.map(({ person, titles }) => ({ ...person, knownFor: titles.slice(0, 2).join(', ') }));
}

/** Paginated popular actors from TMDB for infinite scrolling on Browse → Actors. */
export async function popularPeoplePage(page: number): Promise<TrendingPerson[]> {
	if (!tmdbKey()) return [];
	type RawKnown = { title?: string; name?: string };
	type RawPerson = { id: number; name: string; profile_path?: string | null; known_for_department?: string; adult?: boolean; known_for?: RawKnown[] };
	const data = await tmdbGet<{ results?: RawPerson[] }>('/person/popular', { page: String(page) });
	return (data?.results ?? [])
		.filter((p) => !p.adult && p.profile_path && (!p.known_for_department || p.known_for_department === 'Acting'))
		.map((p) => ({
			id: p.id,
			name: p.name,
			photo: `${IMAGE}${p.profile_path}`,
			knownFor: (p.known_for ?? []).map((k) => k.title ?? k.name ?? '').filter(Boolean).slice(0, 2).join(', ')
		}));
}

export type PersonRoleFilter = 'all' | 'live' | 'voice' | 'directing' | 'writing';

const peopleRoleMem = new Map<string, { at: number; value: TrendingPerson[] }>();

/** Discover people filtered by role and language/origin, sorted by recent trending or all-time most-voted hits, cached 12h. */
export async function peopleByRoleTmdb(
	role: PersonRoleFilter,
	page = 1,
	sort: 'trending' | 'popular' = 'trending',
	lang = ''
): Promise<TrendingPerson[]> {
	if (!tmdbKey()) return [];
	const cleanLang = /^[a-z]{2}$/.test(lang) ? lang : '';
	const cacheKey = `people-role4:${role}:${sort}:${cleanLang || 'any'}:p${page}`;
	const mem = peopleRoleMem.get(cacheKey);
	if (mem && Date.now() - mem.at < 12 * 60 * 60 * 1000) return mem.value;
	const kept = getOrderCache(cacheKey);
	if (kept && Date.now() - kept.at < 12 * 60 * 60 * 1000) {
		const val = kept.value as TrendingPerson[];
		peopleRoleMem.set(cacheKey, { at: kept.at, value: val });
		return val;
	}

	type Credit = { id: number; name: string; profile_path?: string | null; order?: number; department?: string; job?: string; known_for_department?: string };
	type Title = { id: number; title?: string; name?: string; vote_count?: number; adult?: boolean; original_language?: string };

	const recentYear = new Date().getFullYear() - 3;
	const movieParams: Record<string, string> = {
		sort_by: sort === 'popular' ? 'vote_count.desc' : 'popularity.desc',
		'vote_count.gte': sort === 'popular' ? (cleanLang && cleanLang !== 'en' ? '150' : '1500') : '40',
		page: String(page)
	};
	const tvParams: Record<string, string> = {
		sort_by: sort === 'popular' ? 'vote_count.desc' : 'popularity.desc',
		'vote_count.gte': sort === 'popular' ? (cleanLang && cleanLang !== 'en' ? '100' : '500') : '30',
		page: String(page)
	};
	if (sort === 'trending') {
		movieParams['primary_release_date.gte'] = `${recentYear}-01-01`;
		tvParams['first_air_date.gte'] = `${recentYear}-01-01`;
	}
	if (cleanLang) {
		movieParams.with_original_language = cleanLang;
		tvParams.with_original_language = cleanLang;
	}
	if (role === 'voice') {
		movieParams.with_genres = '16';
		tvParams.with_genres = '16';
	} else if (role === 'live') {
		movieParams.without_genres = '16';
		tvParams.without_genres = '16';
	}

	const [films, series] = await Promise.all([
		tmdbGet<{ results?: Title[] }>('/discover/movie', movieParams),
		tmdbGet<{ results?: Title[] }>('/discover/tv', tvParams)
	]);
	const perKind = sort === 'popular' ? 10 : 8;
	const titles = [
		...(films?.results ?? []).slice(0, perKind).map((t, rank) => ({ ...t, kind: 'movie' as const, rank })),
		...(series?.results ?? []).slice(0, perKind).map((t, rank) => ({ ...t, kind: 'tv' as const, rank }))
	].filter((t) => !t.adult && (!cleanLang || !t.original_language || t.original_language === cleanLang));

	const people = new Map<number, { person: TrendingPerson; score: number; titles: string[] }>();
	const creditsList = await Promise.all(
		titles.map((t) =>
			tmdbGet<{ cast?: Credit[]; crew?: Credit[] }>(t.kind === 'movie' ? `/movie/${t.id}/credits` : `/tv/${t.id}/aggregate_credits`).then(
				(credits) => ({ t, cast: credits?.cast ?? [], crew: credits?.crew ?? [] })
			)
		)
	);
	for (const { t, cast, crew } of creditsList) {
		const list =
			role === 'directing'
				? crew.filter((c) => c.job === 'Director' || c.department === 'Directing' || c.known_for_department === 'Directing').slice(0, 3)
				: role === 'writing'
					? crew.filter((c) => c.department === 'Writing' || c.job === 'Writer' || c.job === 'Screenplay' || c.job === 'Creator').slice(0, 3)
					: cast.filter((c) => !c.known_for_department || c.known_for_department === 'Acting').slice(0, 6);
		const popWeight = sort === 'popular' ? Math.log10(Math.max(100, t.vote_count ?? 100)) : 1;
		list.forEach((c, idx) => {
			if (!c.profile_path) return;
			const score = (perKind + 6 - t.rank) * (6 - idx) * popWeight;
			const known = people.get(c.id);
			const name = t.title ?? t.name ?? '';
			if (known) {
				known.score += score;
				if (name && !known.titles.includes(name)) known.titles.push(name);
			} else {
				people.set(c.id, {
					person: { id: c.id, name: c.name, photo: `${IMAGE}${c.profile_path}`, knownFor: '' },
					score,
					titles: name ? [name] : []
				});
			}
		});
	}
	const list = [...people.values()]
		.sort((a, b) => b.score - a.score)
		.slice(0, 40)
		.map(({ person, titles: ts }) => ({ ...person, knownFor: ts.slice(0, 2).join(', ') }));
	const now = Date.now();
	if (list.length) {
		peopleRoleMem.set(cacheKey, { at: now, value: list });
		saveOrderCache(cacheKey, list, now);
	}
	return list;
}

export interface TmdbPersonHit {
	id: number;
	sourceId: string;
	name: string;
	photo: string | null;
	department: string;
	knownFor: string;
	popularity: number;
}

/** Search all people on TMDB (actors, directors, composers, crew). */
export async function searchPeopleTmdb(query: string, limit = 30): Promise<TmdbPersonHit[]> {
	const trimmed = query.trim();
	if (trimmed.length < 2 || !tmdbKey()) return [];
	type RawPerson = {
		id: number;
		name?: string;
		profile_path?: string | null;
		known_for_department?: string;
		popularity?: number;
		adult?: boolean;
		known_for?: { title?: string; name?: string }[];
	};
	const data = await tmdbGet<{ results?: RawPerson[] }>('/search/person', {
		query: trimmed,
		include_adult: 'false'
	});
	return (data?.results ?? [])
		.filter((p) => !p.adult && p.name)
		.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
		.slice(0, limit)
		.map((p) => ({
			id: p.id,
			sourceId: `tmdb:${p.id}`,
			name: p.name!,
			photo: p.profile_path ? `${IMAGE}${p.profile_path}` : null,
			department: p.known_for_department ?? '',
			knownFor: (p.known_for ?? [])
				.map((k) => k.title ?? k.name ?? '')
				.filter(Boolean)
				.slice(0, 3)
				.join(', '),
			popularity: p.popularity ?? 0
		}));
}

export async function fetchImdbId(
	title: string,
	type: 'movie' | 'tv'
): Promise<string | null> {
	if (!tmdbKey()) return null;

	try {
		// (Through tmdbFind, so a TMDB outage is noted as no answer, not kept as a miss.)
		const searchData = await tmdbFind<{ results?: { id: number; title?: string; name?: string }[] }>(`/search/${type}`, { query: title });
		if (!searchData || searchData === 'missing') return null;

		// The one named exactly that, else the top one: TMDB's top hit for "Re:ZERO … The Frozen
		// Bond" is the better-known Memory Snow.
		const same = (t?: string) => Boolean(t) && normalizeTitle(t!) === normalizeTitle(title);
		// A film must match by name: an inexact top hit would attach another film's IMDb subtitles.
		const item = searchData.results?.find((r) => same(r.title ?? r.name)) ?? (type === 'tv' ? searchData.results?.[0] : undefined);
		if (!item) return null;

		const detail =
			type === 'movie'
				? await tmdbFind<{ imdb_id?: string }>(`/movie/${item.id}`)
				: await tmdbFind<{ imdb_id?: string }>(`/tv/${item.id}/external_ids`);
		return detail && detail !== 'missing' ? detail.imdb_id ?? null : null;
	} catch {
		return null;
	}
}

export async function fetchEnglishTitle(
	title: string,
	type: 'movie' | 'tv'
): Promise<string | null> {
	if (!tmdbKey()) return null;

	try {
		const data = await tmdbFind<{
			results?: { name?: string; title?: string; original_name?: string; original_title?: string }[];
		}>(`/search/${type}`, { query: title });
		if (!data || data === 'missing') return null;
		const item = data.results?.[0];
		if (!item) return null;

		const eng = type === 'tv' ? item.name : item.title;
		if (eng && eng.toLowerCase() !== title.toLowerCase()) return eng;
		return null;
	} catch {
		return null;
	}
}

export async function fetchAlternativeTitles(
	title: string,
	type: 'movie' | 'tv'
): Promise<string[]> {
	if (!tmdbKey()) return [];

	try {
		const data = await tmdbFind<{
			results?: { name?: string; title?: string; original_name?: string; original_title?: string }[];
		}>(`/search/${type}`, { query: title });
		if (!data || data === 'missing') return [];
		const item = data.results?.[0];
		if (!item) return [];

		const titles: string[] = [];
		const eng = type === 'tv' ? item.name : item.title;
		const orig = type === 'tv' ? item.original_name : item.original_title;
		if (eng && eng.toLowerCase() !== title.toLowerCase()) titles.push(eng);
		if (orig && orig.toLowerCase() !== title.toLowerCase() && orig !== eng) titles.push(orig);
		return titles;
	} catch {
		return [];
	}
}

export interface CastMember {
	id: number;
	name: string;
	character: string;
	photo: string | null;
	/** How old they were when it came out (withAges); missing when their birthday isn't known. */
	age?: number;
}

/** A person's birthday and day of death on TMDB ('' when it doesn't know), kept half a year. */
async function bornOf(id: number): Promise<{ born: string; died: string } | null> {
	const key = `tmdb-born1|${id}`;
	const kept = getOrderCache(key);
	if (kept && Date.now() - kept.at < 180 * 24 * 60 * 60 * 1000) return kept.value as { born: string; died: string };
	const person = await tmdbGet<{ birthday?: string | null; deathday?: string | null }>(`/person/${id}`);
	if (!person) return null;
	const value = { born: person.birthday ?? '', died: person.deathday ?? '' };
	saveOrderCache(key, value, Date.now());
	return value;
}

const isDay = (text: string | undefined | null): text is string => Boolean(text && /^\d{4}-\d{2}-\d{2}$/.test(text));

/** Whole years from one YYYY-MM-DD day to another. */
function yearsBetween(from: string, to: string): number {
	const [fy, fm, fd] = from.split('-').map(Number);
	const [ty, tm, td] = to.split('-').map(Number);
	return ty - fy - (tm < fm || (tm === fm && td < fd) ? 1 : 0);
}

/**
 * Each cast member's age on `date` (the film's release, the episode's first showing), from their
 * birthday. Nobody's given one for a day after they died (old footage). Birthdays are asked six at
 * a time and kept; any not known within 4 seconds are left out this time and there the next.
 */
export async function withAges(cast: CastMember[], date: string | undefined): Promise<CastMember[]> {
	if (!isDay(date) || !cast.length) return cast;
	const ages = new Map<number, number>();
	let next = 0;
	const work = Promise.all(
		Array.from({ length: Math.min(6, cast.length) }, async () => {
			while (next < cast.length) {
				const member = cast[next++];
				const born = await bornOf(member.id).catch(() => null);
				if (!born || !isDay(born.born) || (isDay(born.died) && born.died < date)) continue;
				const age = yearsBetween(born.born, date);
				if (age >= 0 && age < 120) ages.set(member.id, age);
			}
		})
	);
	await Promise.race([work, new Promise((resolve) => setTimeout(resolve, 4000))]);
	return cast.map((member) => (ages.has(member.id) ? { ...member, age: ages.get(member.id) } : member));
}

export async function fetchCast(
	title: string,
	type: 'movie' | 'tv',
	id?: number,
	/** false: no birthday lookups (callers that don't show ages; they can take 4 s). */
	ages = true,
	/** Without a number: the one that came out this year first, not a remake. */
	year = ''
): Promise<CastMember[]> {
	const key = tmdbKey();
	if (!key) return [];

	try {
		if (!id) {
			const named = async (released: string) =>
				(await tmdbGet<{ results?: { id: number }[] }>(`/search/${type}`, { query: title, ...(released && { [type === 'tv' ? 'first_air_date_year' : 'year']: released }) }))?.results?.[0]?.id;
			id = (year ? await named(year) : 0) || (await named(''));
			if (!id) return [];
		}

		// The title with its credits: a film's release day gives each actor's age then.
		const found = await tmdbGet<{
			release_date?: string;
			credits?: { cast?: { id: number; name: string; character: string; profile_path?: string | null; order?: number }[] };
		}>(`/${type}/${id}`, { append_to_response: 'credits' });
		if (!found) return [];

		const cast = (found.credits?.cast ?? [])
			.sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
			.slice(0, 30)
			.map((c) => ({
				id: c.id,
				name: c.name,
				character: c.character,
				photo: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : null
			}));
		// (A whole show's cast has no one day: ages go with an episode's, fetchEpisodeCast.)
		return type === 'movie' && ages ? withAges(cast, found.release_date) : cast;
	} catch {
		return [];
	}
}

export async function fetchEpisodeCast(
	title: string,
	season: number,
	episode: number,
	id?: number,
	date = ''
): Promise<CastMember[]> {
	const key = tmdbKey();
	if (!key) return [];

	try {
		if (!id) {
			const search = await tmdbGet<{ results?: { id: number }[] }>('/search/tv', { query: title });
			id = search?.results?.[0]?.id;
			if (!id) return [];
		}

		type Credits = {
			cast?: { id: number; name: string; character: string; profile_path?: string | null; order?: number }[];
			guest_stars?: { id: number; name: string; character: string; profile_path?: string | null; order?: number }[];
		};
		const ask = (s: number, number: number) => tmdbGet<{ air_date?: string; credits?: Credits }>(
			`/tv/${id}/season/${s}/episode/${number}`,
			{ append_to_response: 'credits' }
		);
		const answer = async (s: number, e: number) => {
			const found = await ask(s, e);
			if (found) return found;
			// (A show TMDB numbers straight through: by the number it has there, countFromOne.)
			const listed = await tmdbGet<{ episodes?: Numbered[] }>(`/tv/${id}/season/${s}`);
			const own = listed?.episodes?.find((one) => one.episode_number === e)?.own_number;
			return own ? ask(s, own) : null;
		};
		let credits = await answer(tmdbSeasonOf(id, season), episode);
		if (date && credits?.air_date !== date) {
			const show = await tmdbGet<{ seasons?: { season_number: number; air_date?: string }[] }>(`/tv/${id}`);
			const numbers = (show?.seasons ?? []).filter(s => s.season_number > 0 && s.air_date && s.air_date <= date)
				.sort((a, b) => b.air_date!.localeCompare(a.air_date!));
			const closest = numbers[0]?.season_number;
			const list = closest === undefined ? null : await tmdbGet<{ episodes?: { air_date?: string; episode_number: number }[] }>(`/tv/${id}/season/${closest}`);
			const matches = list?.episodes?.filter(e => e.air_date === date);
			credits = closest !== undefined && matches?.length === 1 ? await answer(closest, matches[0].episode_number) : null;
			if (credits?.air_date !== date) credits = null;
		}

		const mainCast = (credits?.credits?.cast ?? []).map(c => ({ ...c, isGuest: false }));
		const guests = (credits?.credits?.guest_stars ?? []).map(c => ({ ...c, isGuest: true }));
		const all = [...mainCast, ...guests];
		if (!all.length) return fetchCast(title, 'tv', id);

		const seen = new Set<number>();
		const unique = all.filter(c => { if (seen.has(c.id)) return false; seen.add(c.id); return true; });

		const cast = unique
			.sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
			.slice(0, 30)
			.map((c) => ({
				id: c.id,
				name: c.name,
				character: c.character + (c.isGuest ? ' (Guest)' : ''),
				photo: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : null
			}));
		return withAges(cast, credits?.air_date);
	} catch {
		return [];
	}
}

export async function fetchEpisodeNames(
	showTitle: string,
	seasonNumber: number
): Promise<Record<number, string>> {
	const key = tmdbKey();
	if (!key) return {};

	try {
		const searchUrl = new URL(`${BASE}/search/tv`);
		const { title, year } = releaseParts(showTitle);
		searchUrl.searchParams.set('query', title);
		if (year) searchUrl.searchParams.set('first_air_date_year', year);
		const searchResp = await askTmdb(searchUrl, authorize(searchUrl, key));
		if (!searchResp.ok) return {};

		const searchData = (await searchResp.json()) as {
			results?: SeriesHit[];
		};
		const show = seriesHit(searchData.results ?? [], title, year);
		if (!show) return {};

		const seasonData = await tmdbGet<{ episodes?: { episode_number: number; name: string }[] }>(`/tv/${show.id}/season/${seasonNumber}`);

		const names: Record<number, string> = {};
		for (const ep of seasonData?.episodes ?? []) {
			if (ep.episode_number != null && ep.name) {
				names[ep.episode_number] = ep.name;
			}
		}
		return names;
	} catch {
		return {};
	}
}
