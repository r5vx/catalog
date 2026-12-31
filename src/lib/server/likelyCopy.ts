/**
 * What a title's copies are picked by (copyChoice.ts has the rule), as far as it's known here: its own language, the
 * one this profile picked for it, what's known of each copy, and the copy a show was last watched on. So the title
 * lookup (/api/watch/resolve) gets the copy ready that the player will start, and the Roku plays the same one.
 */
import { audioWanted, ownLanguage, type Choosing, type LastCopy } from '$lib/copyChoice';
import { languageNameOf } from '$lib/i18n/languages';
import { movieCopyKey, type MovieCopy } from '$lib/watch';
import { filmLanguage, keptLanguage } from './animeFilm';
import { audioLanguageName, dubLanguage } from './audioLanguage';
import { tmdbShow } from './combinedEpisodes';
import { keptSharpness } from './copySharpness';
import { getOrderCache, lastEpisodeCopy, saveOrderCache } from './db/queries';
import { currentProfile } from './profile';

/** Whether a title is an anime, and its own language; null when TMDB doesn't say. */
export const titleLanguage = (title: string, type: string, year: string, id = 0) =>
	type === 'movie'
		? filmLanguage(title, year, id)
		: keptLanguage(`tv|${id ? `tmdb:${id}` : `${title.toLowerCase()}|${year}`}`, async () => {
				const show = await tmdbShow(title, year, id);
				return show && { anime: show.anime, original: show.language ?? '' };
			});

/** The language this profile picked for a show ("Japanese"), '' for none. (/api/watch/show-audio) */
const showAudioKey = (title: string) => `show-audio|${currentProfile()}|${title.trim().toLowerCase()}`;
export const keptShowAudio = (title: string) => languageNameOf(String(getOrderCache(showAudioKey(title))?.value ?? ''));
export const keepShowAudio = (title: string, language: string) => {
	try {
		saveOrderCache(showAudioKey(title), language, Date.now());
	} catch (error) {
		// The chosen sound track is already playing; a full disk must not turn remembering it
		// into a failed request (SQLite reports FULL its own way).
		const problem = error as { code?: string; errcode?: number; message?: string };
		const full = problem?.code === 'ENOSPC' || problem?.errcode === 13 || /database or disk is full|SQLITE_FULL/i.test(problem?.message ?? '');
		if (!full) throw error;
	}
};

/** The languages in each copy's sound, as heard when it last played; [] is one track that doesn't say. (/api/watch/copy-audio) */
export const soundsKey = (copy: string) => `copy-audio|${copy}`;
export function keptSounds(copies: string[]): Record<string, string[]> {
	return Object.fromEntries(copies.flatMap((copy) => {
		const kept = getOrderCache(soundsKey(copy))?.value;
		return Array.isArray(kept) ? [[copy, kept.map(String)]] : [];
	}));
}

/** The copy a show was last watched on, or goes on on, and how sharp it is where that's known. */
export function lastCopyOf(title: string, year: string, id: number, dated: boolean): (LastCopy & { season: number; episode: number; finished: 0 | 1 }) | null {
	const last = lastEpisodeCopy(title, year, id, dated);
	if (!last) return null;
	const key = movieCopyKey(last);
	return { ...last, mbps: keptSharpness([key])[key]?.mbps };
}

/** `dub`: this device starts anime in English (Settings → Playback). */
export async function choosingFor(title: string, type: string, year: string, { id = 0, last = null, dub = false }: { id?: number; last?: LastCopy | null; dub?: boolean } = {}) {
	// (Without waiting on a TMDB that doesn't answer: copies called "Japanese" are an anime's.)
	const known = await Promise.race([titleLanguage(title, type, year, id), new Promise<null>((late) => setTimeout(() => late(null), 3000))]);
	const picked = keptShowAudio(title);
	const catalog = audioLanguageName(dubLanguage());
	return <T extends MovieCopy>(files: T[]): Choosing<T> & { anime: boolean } => {
		const anime = known?.anime || (!known?.original && files.some((file) => file.audio === 'Japanese'));
		const original = ownLanguage(known?.original ?? '', anime);
		const copies = files.map(movieCopyKey);
		return {
			languages: audioWanted({ picked, catalog, original, anime, dub }),
			original, anime: Boolean(anime), movie: type === 'movie', last, samples: keptSharpness(copies), heard: keptSounds(copies)
		};
	};
}
