/**
 * A profile's language choices (Settings → Language; owner, 2026-12-11: "if they pick hindi, it
 * will prioritize hindi copies and be on those by default, and same with subtitles").
 *
 * Kept per profile in the library as one JSON value (`language-prefs|<profile>`). The older
 * audio language (owner, 2026-11-04: Movy's dubbed copies in German, French, Hindi or Spanish,
 * `audio-language|<profile>`) is read as the dub choice until the profile saves new prefs.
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

/** The dub language picked (any language), or '' for the original audio. */
export const dubLanguage = (profile = currentProfile()): LanguageCode | '' => languagePrefs(profile).dub;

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
