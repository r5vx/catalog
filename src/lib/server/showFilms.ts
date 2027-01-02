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
const animeLanguage = (language?: string) => language === 'ja' || language === 'zh';
const isAnime = (show: AboutShow) => animeLanguage(show.original_language) && (show.genres ?? []).some((g) => g.id === 16);

/** Whether a show is anime: Japanese or Chinese animation. Kept a month. */
export async function isAnimeShow(showId: number): Promise<boolean> {
	const cacheKey = `show-anime2|${showId}`;
	const kept = getOrderCache(cacheKey);
	if (kept && Date.now() - kept.at < 30 * DAY) return kept.value === true;
	const show = await aboutShow(showId);
	if (!show?.name) return false;
	saveOrderCache(cacheKey, isAnime(show), Date.now());
	return isAnime(show);
}

const askingFilms = new Map<number, Promise<ShowFilm[]>>();
/** The show's films, oldest first (TMDB, three pages of its search at most). Kept a week. */
export async function filmsOfShow(showId: number): Promise<ShowFilm[]> {
	const kept = getOrderCache(`show-films4|${showId}`);
	if (kept && Date.now() - kept.at < 7 * DAY) return kept.value as ShowFilm[];
	// (Its page, the player and the Specials list all ask at about the same moment.)
	let films = askingFilms.get(showId);
	if (!films) {
		films = findFilms(showId).finally(() => askingFilms.delete(showId));
		askingFilms.set(showId, films);
	}
	return films;
}

async function findFilms(showId: number): Promise<ShowFilm[]> {
	const cacheKey = `show-films4|${showId}`;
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
	const series = await seriesNamed(key);
	const own = normalizeTitle(show.name);
	// A series whose name goes on from this one's has its films itself (Naruto Shippuden's aren't Naruto's).
	const longer = series.map((s) => s.name).filter((name) => name !== own && name.startsWith(`${own} `));
	// Films named without a ": " or "the Movie" in between: "HAIKYU!! The Dumpster Battle", "One Piece Film Red".
	// (Not for a name of one plain word: "Monster Strike" isn't Monster's.)
	const goesOn = key.includes(' ') || /[^\p{L}\p{N}\s]$/u.test(show.name);
	const isOurs = (title: string) => {
		const name = normalizeTitle(title);
		if (longer.some((other) => name === other || name.startsWith(`${other} `))) return false;
		return franchiseKey(title) === key || (goesOn && `${name} `.startsWith(`${key} `) && !/\b(?:ova|oad|live|stage|concert|musical|fan made|fan film)\b/.test(name));
	};
	for (let page = 1; page <= 3; page++) {
		const found = await tmdbGet<Found>('/search/movie', { query: key, page: String(page) });
		if (!found) break;
		for (const r of found.results) {
			if (!r.release_date || r.release_date > today) continue;
			if (!animeLanguage(r.original_language) || !(r.genre_ids ?? []).includes(16)) continue;
			if (!isOurs(r.title)) continue;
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
	// Not a small spin-off, which has only the films named after it: Attack on Titan had no films at all,
	// all of them going to its Chibi Theater and Junior High (2026-12-14).
	const mine = show.first_air_date ?? '';
	const starts = startsAmong(series, key);
	if (starts.includes(mine)) {
		const owner = (date: string) => [...starts].reverse().find((start) => start <= date) ?? starts[0];
		list = list.filter((film) => owner(film.date) === mine);
	} else if (series.some((s) => s.start === mine)) list = list.filter((film) => normalizeTitle(film.title).startsWith(own));
	// (A page TMDB didn't answer: asked again next time. "No films" was kept a week.)
	if (!noAnswerSince('TMDB', since)) saveOrderCache(cacheKey, list, Date.now());
	return list;
}

/** `votes`: how many rated it on TMDB, which tells a series from a small spin-off. `original`: its Japanese name. */
type Series = { name: string; original: string; key: string; start: string; votes: number };
/** The Japanese animated series TMDB finds by a name. Kept a week. */
async function seriesNamed(key: string): Promise<Series[]> {
	const cacheKey = `series-named2|${key}`;
	const kept = getOrderCache(cacheKey);
	if (kept && Date.now() - kept.at < 7 * DAY) return kept.value as Series[];
	type Row = { name?: string; original_name?: string; first_air_date?: string; original_language?: string; genre_ids?: number[]; vote_count?: number };
	const found = await tmdbGet<{ results?: Row[] }>('/search/tv', { query: key });
	if (!found) return [];
	const series = (found.results ?? [])
		.filter((r) => r.name && r.first_air_date && animeLanguage(r.original_language) && (r.genre_ids ?? []).includes(16))
		.map((r) => ({ name: normalizeTitle(r.name!), original: normalizeTitle(r.original_name ?? ''), key: franchiseKey(r.name!), start: r.first_air_date!, votes: r.vote_count ?? 0 }));
	saveOrderCache(cacheKey, series, Date.now());
	return series;
}

/** When each series of a name began, oldest first: remakes, and others about as well known, but no small spin-offs. */
function startsAmong(series: Series[], key: string): string[] {
	const sharing = series.filter((s) => s.key === key).sort((a, b) => b.votes - a.votes);
	const [main] = sharing;
	return [...new Set(sharing.filter((s) => s.name === main.name || s.votes >= main.votes / 5).map((s) => s.start))].sort();
}

/** When each series of a show's name began (Doraemon: 1979 and 2005), oldest first. */
export async function startsOfName(name: string): Promise<string[]> {
	const key = franchiseKey(name);
	return key ? startsAmong(await seriesNamed(key), key) : [];
}

/** The names of the series that go on from this one's: "fairy tail 100 years quest", "naruto shippuden". */
export async function spinOffsOf(name: string): Promise<string[]> {
	const key = franchiseKey(name);
	const own = normalizeTitle(name);
	if (!key) return [];
	return (await seriesNamed(key)).filter((s) => s.name !== own && s.name.startsWith(`${own} `)).flatMap((s) => [s.name, s.original]).filter(Boolean);
}

/* ------------------------------------------------ Browse */

/**
 * The best-known anime shows' name starts, so Browse can tell a film that has a show to go under
 * (Dragon Ball Z: Broly under Dragon Ball Z) from one that stands alone (Spirited Away). TMDB's
 * 200 most-voted Japanese animated series, made again weekly; the shows Browse itself lists are
 * added as they come.
 */
const KEYS_CACHE = 'anime-show-keys2';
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
				with_original_language: 'ja|zh',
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
