/**
 * A profile's language choices (Settings → Language). Audio automatically prefers Catalog's own
 * language, then English, then the original: there is no manual dub override any more.
 *
 * Kept per profile in the library as one JSON value (`language-prefs|<profile>`). Older saved
 * `dub` and `audio-language|<profile>` values are still readable, but no longer change playback.
 */
import { getOrderCache, saveOrderCache } from './db/queries';
import { currentProfile } from './profile';
import { MOVY_DUB_NAMES, type MovyDub } from './sources/movy';
import { DEFAULT_PREFS, languageByCode, readPrefs, subtitleLanguage, type LanguageCode, type LanguagePrefs } from '$lib/i18n/languages';

export const AUDIO_LANGUAGES = Object.keys(MOVY_DUB_NAMES) as MovyDub[];
const oldKeyOf = (profile: number) => `audio-language|${profile}`;
const keyOf = (profile: number) => `language-prefs|${profile}`;

/** Everything the profile chose (defaults where it chose nothing). */
export function languagePrefs(profile = currentProfile()): LanguagePrefs {
	const kept = getOrderCache(keyOf(profile))?.value;
	if (kept && typeof kept === 'object') return readPrefs(kept);
	const old = getOrderCache(oldKeyOf(profile))?.value;
	return { ...DEFAULT_PREFS, dub: typeof old === 'string' && languageByCode(old) ? (old as LanguageCode) : '' };
}

export function saveLanguagePrefs(prefs: Partial<LanguagePrefs>, profile = currentProfile()): LanguagePrefs {
	const next = readPrefs({ ...languagePrefs(profile), ...prefs });
	saveOrderCache(keyOf(profile), next, Date.now());
	return next;
}

/** Catalog's own language is the audio preference; the English fallback comes next. */
export const dubLanguage = (profile = currentProfile()): LanguageCode => languagePrefs(profile).app;

/** Audio names in order to prefer: Catalog's language, then English (once if it is English). */
export function preferredAudioLanguages(profile = currentProfile()): string[] {
	const primary = audioLanguageName(dubLanguage(profile)) || 'English';
	return primary === 'English' ? ['English'] : [primary, 'English'];
}

/** The dub language when Movy has copies in it (its dub servers), else ''. */
export function audioLanguage(profile = currentProfile()): MovyDub | '' {
	const dub = dubLanguage(profile);
	return (AUDIO_LANGUAGES as string[]).includes(dub) ? (dub as MovyDub) : '';
}

export function setAudioLanguage(language: string, profile = currentProfile()): void {
	saveLanguagePrefs({ dub: languageByCode(language) ? (language as LanguageCode) : '' }, profile);
}

/** The language's name as copies are labelled ("Spanish"), or '' for the original audio. */
export const audioLanguageName = (language: string) => (language ? (languageByCode(language)?.name ?? '') : '');

/** The subtitle language's name ("Hindi"), for the player. */
export const subtitleLanguageName = (profile = currentProfile()) => languageByCode(subtitleLanguage(languagePrefs(profile)))?.name ?? 'English';
