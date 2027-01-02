import { tmdbGet } from './metadata/tmdb';
import { getOrderCache, saveOrderCache } from './db/queries';

/**
 * Whether a title is an anime (Japanese original language and TMDB's Animation genre: a film that merely has a
 * Japanese dub, Avatar, isn't), and its own language ("ja"). The player starts an anime in Japanese, and passes over
 * a copy with no sound in the title's language nor in English (Digger's only Showbox copies had Russian, Ukrainian,
 * Kazakh and Uzbek, 2026-11-16).
 *
 * AniList knowing a title isn't enough: it has an anime called "The Odyssey", so the 2026 film got
 * that anime's subtitles first, and they never matched (2026-11-08).
 */
export type TitleLanguage = { anime: boolean; original: string };

/** What `ask` says of a title, kept a month. Null isn't kept: TMDB not answering isn't "not anime". */
export async function keptLanguage(title: string, ask: () => Promise<TitleLanguage | null>): Promise<TitleLanguage | null> {
	const key = `is-anime3|${title}`;
	const kept = getOrderCache(key);
	if (kept && Date.now() - kept.at < 30 * 24 * 60 * 60 * 1000) return kept.value as TitleLanguage;
	const answer = await ask().catch(() => null);
	if (answer) saveOrderCache(key, answer, Date.now());
	return answer;
}

type Film = { original_language?: string; genre_ids?: number[]; genres?: { id: number }[]; title?: string };

/** A film's, by its TMDB number where that's known, else by its name and year. (A show's: titleLanguage, likelyCopy.ts.) */
export const filmLanguage = (title: string, year: string, id = 0) =>
	keptLanguage(`movie|${id ? `tmdb:${id}` : `${title.toLowerCase()}|${year}`}`, async () => {
		const found = id
			? await tmdbGet<Film>(`/movie/${id}`).then((film) => film && [film])
			: await tmdbGet<{ results?: Film[] }>('/search/movie', { query: title, ...(year ? { year } : {}) }).then((answer) => answer && (answer.results ?? []));
		if (!found) return null;
		const film = found.find((one) => id || one.title?.toLowerCase() === title.toLowerCase()) ?? found[0];
		const genres = film?.genre_ids ?? film?.genres?.map((genre) => genre.id) ?? [];
		return { anime: (film?.original_language === 'ja' || film?.original_language === 'zh') && genres.includes(16), original: film?.original_language ?? '' };
	});

/** Null when TMDB didn't answer. */
export const isAnimeFilm = async (title: string, year: string, id = 0): Promise<boolean | null> =>
	(await filmLanguage(title, year, id))?.anime ?? null;

/** Being asked now, so a page of the same titles asks once. */
const askingKeys = new Map<string, Promise<boolean>>();
/** Longest a page waits for TMDB about one title. The answer is kept when it does come. */
const KEY_WAIT = 2000;

/**
 * Whether a title key ("tmdb:tv:123", "tmdb:movie:456", "anilist:789") is anime. Kept a month, so
 * hiding anime across friend activity, Continue Watching or lists doesn't ask TMDB again.
 * Unknown keys, a failed lookup or a slow one are not anime (never hide on a guess).
 */
export async function isAnimeKey(key?: string | null): Promise<boolean> {
	if (!key) return false;
	if (key.startsWith('anilist:')) return true;
	const match = /^tmdb:(movie|tv):(\d+)$/.exec(key);
	if (!match) return false;
	const cacheKey = `is-anime-key2|${key}`;
	const kept = getOrderCache(cacheKey);
	if (kept && Date.now() - kept.at < 30 * 24 * 60 * 60 * 1000) return kept.value === true;
	let ask = askingKeys.get(key);
	if (!ask) {
		ask = tmdbGet<{ original_language?: string; genres?: { id: number }[] }>(`/${match[1]}/${match[2]}`)
			.then((detail) => {
				if (!detail) return false;
				const anime = (detail.original_language === 'ja' || detail.original_language === 'zh') && Boolean(detail.genres?.some((genre) => genre.id === 16));
				saveOrderCache(cacheKey, anime, Date.now());
				return anime;
			})
			.catch(() => false)
			.finally(() => askingKeys.delete(key));
		askingKeys.set(key, ask);
	}
	return Promise.race([ask, new Promise<boolean>((late) => setTimeout(() => late(false), KEY_WAIT))]);
}
