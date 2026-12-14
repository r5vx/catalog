/**
 * An anime's films, for its Specials tab, and the other way round: which show a film belongs to,
 * so Browse can show it under its show instead of beside it (owner, 2026-12-06: "it would be
 * better to have all the movies / ovas for an anime to be in the anime's specials tab").
 *
 * A film belongs to a show when the start of their names is the same: what comes before the
 * first ": ", " - " or " the Movie" ("Doraemon: Nobita's Dinosaur" → "doraemon", "Demon Slayer
 * -Kimetsu no Yaiba- The Movie: Mugen Train" → "demon slayer"). TMDB has no link between a show
 * and its films (collections are films only), so names are what there is. Only Japanese
 * animated films count, so a live-action film of the same name never joins an anime.
 * Searching still finds every film on its own.
 */
import { tmdbGet } from './metadata/tmdb';
import { normalizeTitle } from './metadata/types';
import { getOrderCache, saveOrderCache } from './db/queries';
import { noAnswerSince } from './noAnswer';

const DAY = 24 * 60 * 60 * 1000;

/** The start of a name that a show and its films share, normalized ('' when there's nothing to go on). */
export function franchiseKey(title: string): string {
	const start = title.split(/:\s|\s[-–—]\s?|\s(?:the\s)?movie\b/i)[0] ?? title;
	const key = normalizeTitle(start);
	// (Too short to tell one show from another: "K", "Air".)
	return key.length >= 4 ? key : '';
}

export type ShowFilm = {
	id: number;
	title: string;
	year: number | null;
	date: string;
	backdrop: string | null;
	poster: string | null;
	overview: string;
};

type Found = {
	total_pages?: number;
	results: { id: number; title: string; release_date?: string; genre_ids?: number[]; original_language?: string; backdrop_path?: string | null; poster_path?: string | null; overview?: string }[];
};

type AboutShow = { name?: string; original_language?: string; genres?: { id: number }[]; first_air_date?: string };
const asking = new Map<number, Promise<AboutShow | null>>();
/** A show on TMDB; asked once for everyone wanting it at the same moment. */
function aboutShow(showId: number): Promise<AboutShow | null> {
	let show = asking.get(showId);
	if (!show) {
		show = tmdbGet<AboutShow>(`/tv/${showId}`).finally(() => asking.delete(showId));
		asking.set(showId, show);
	}
	return show;
}
const isAnime = (show: AboutShow) => show.original_language === 'ja' && (show.genres ?? []).some((g) => g.id === 16);

/** Whether a show is anime: Japanese, and animated. Kept a month. */
export async function isAnimeShow(showId: number): Promise<boolean> {
	const cacheKey = `show-anime|${showId}`;
	const kept = getOrderCache(cacheKey);
	if (kept && Date.now() - kept.at < 30 * DAY) return kept.value === true;
	const show = await aboutShow(showId);
	if (!show?.name) return false;
	saveOrderCache(cacheKey, isAnime(show), Date.now());
	return isAnime(show);
}

/** The show's films, oldest first (TMDB, three pages of its search at most). Kept a week. */
export async function filmsOfShow(showId: number): Promise<ShowFilm[]> {
	const cacheKey = `show-films2|${showId}`;
	const kept = getOrderCache(cacheKey);
	if (kept && Date.now() - kept.at < 7 * DAY) return kept.value as ShowFilm[];

	const show = await aboutShow(showId);
	if (!show?.name) return [];
	const key = franchiseKey(show.name);
	if (!key || !isAnime(show)) {
		saveOrderCache(cacheKey, [], Date.now());
		return [];
	}
	const today = new Date().toISOString().slice(0, 10);
	const films = new Map<number, ShowFilm>();
	const since = Date.now();
	for (let page = 1; page <= 3; page++) {
		const found = await tmdbGet<Found>('/search/movie', { query: key, page: String(page) });
		if (!found) break;
		for (const r of found.results) {
			if (!r.release_date || r.release_date > today) continue;
			if (r.original_language !== 'ja' || !(r.genre_ids ?? []).includes(16)) continue;
			if (franchiseKey(r.title) !== key) continue;
			films.set(r.id, {
				id: r.id,
				title: r.title,
				year: Number(r.release_date.slice(0, 4)) || null,
				date: r.release_date,
				backdrop: r.backdrop_path ? `https://image.tmdb.org/t/p/w300${r.backdrop_path}` : null,
				poster: r.poster_path ? `https://image.tmdb.org/t/p/w342${r.poster_path}` : null,
				overview: r.overview ?? ''
			});
		}
		if (page >= (found.total_pages ?? 1)) break;
	}
	let list = [...films.values()].sort((a, b) => a.date.localeCompare(b.date));
	// Several series of one name (Doraemon 1979 and 2005, Fullmetal Alchemist and Brotherhood): each
	// film goes with the series that started last before it came out, the earliest series taking
	// any older. Both Doraemons showed all 49 films (owner, 2026-12-06).
	const siblings = await seriesOfName(key);
	const mine = show.first_air_date ?? '';
	if (siblings.length > 1 && mine && siblings.includes(mine)) {
		const owner = (date: string) => [...siblings].reverse().find((start) => start <= date) ?? siblings[0];
		list = list.filter((film) => owner(film.date) === mine);
	}
	// (A page TMDB didn't answer: asked again next time. "No films" was kept a week.)
	if (!noAnswerSince('TMDB', since)) saveOrderCache(cacheKey, list, Date.now());
	return list;
}

/** First air dates (oldest first) of the Japanese animated series whose names start with `key`. */
async function seriesOfName(key: string): Promise<string[]> {
	const found = await tmdbGet<{ results?: { name?: string; first_air_date?: string; original_language?: string; genre_ids?: number[] }[] }>('/search/tv', { query: key });
	const dates = (found?.results ?? [])
		.filter((r) => r.first_air_date && r.original_language === 'ja' && (r.genre_ids ?? []).includes(16) && franchiseKey(r.name ?? '') === key)
		.map((r) => r.first_air_date!);
	return [...new Set(dates)].sort();
}

/* ------------------------------------------------ Browse */

/**
 * The best-known anime shows' name starts, so Browse can tell a film that has a show to go under
 * (Dragon Ball Z: Broly under Dragon Ball Z) from one that stands alone (Spirited Away). TMDB's
 * 200 most-voted Japanese animated series, made again weekly; the shows Browse itself lists are
 * added as they come.
 */
const KEYS_CACHE = 'anime-show-keys1';
let showKeys: Set<string> | null = null;
let makingKeys: Promise<void> | null = null;

function startShowKeys(): void {
	if (showKeys === null) {
		const kept = getOrderCache(KEYS_CACHE);
		showKeys = new Set((kept?.value as string[] | undefined) ?? []);
		if (kept && Date.now() - kept.at < 7 * DAY) return;
	} else if (getOrderCache(KEYS_CACHE) && Date.now() - getOrderCache(KEYS_CACHE)!.at < 7 * DAY) return;
	makingKeys ??= (async () => {
		const found = new Set<string>();
		for (let page = 1; page <= 10; page++) {
			const answer = await tmdbGet<{ results?: { name?: string }[] }>('/discover/tv', {
				page: String(page),
				with_original_language: 'ja',
				with_genres: '16',
				sort_by: 'vote_count.desc',
				include_adult: 'false'
			});
			if (!answer) return;
			for (const show of answer.results ?? []) {
				const key = franchiseKey(show.name ?? '');
				if (key) found.add(key);
			}
		}
		for (const key of found) showKeys!.add(key);
		saveOrderCache(KEYS_CACHE, [...showKeys!], Date.now());
	})()
		.catch(() => {})
		.finally(() => (makingKeys = null));
}

/**
 * The show names, waited for (4 s at most) the first time: Browse's pages are asked at once, and
 * a film on page 1 whose show is on page 2 was kept beside it (Pokémon: The First Movie).
 */
export async function showKeysReady(): Promise<void> {
	startShowKeys();
	if (showKeys!.size || !makingKeys) return;
	await Promise.race([makingKeys, new Promise((done) => setTimeout(done, 4000))]);
}

/** Shows Browse has just listed: their films go under them too. */
export function noteShows(names: string[]): void {
	startShowKeys();
	for (const name of names) {
		const key = franchiseKey(name);
		if (key) showKeys!.add(key);
	}
}

/** Whether a film has a show of its own to go under (its Specials tab). */
export function filmHasShow(title: string): boolean {
	startShowKeys();
	const key = franchiseKey(title);
	return Boolean(key && showKeys!.has(key));
}
