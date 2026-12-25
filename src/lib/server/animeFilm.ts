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
	const key = `is-anime2|${title}`;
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
		return { anime: film?.original_language === 'ja' && genres.includes(16), original: film?.original_language ?? '' };
	});

/** Null when TMDB didn't answer. */
export const isAnimeFilm = async (title: string, year: string, id = 0): Promise<boolean | null> =>
	(await filmLanguage(title, year, id))?.anime ?? null;
