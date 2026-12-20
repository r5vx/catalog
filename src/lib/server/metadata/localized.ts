/**
 * A title's name and description in the profile's language (Settings → Language: "Titles and
 * descriptions in …"), for title pages. Only for showing: the library, searches and playback keep
 * using the English title, which is what the sources match on.
 *
 * Asked of TMDB separately and kept here (per language, for a day), so the shared caches of
 * English details never hold another language.
 */
import { tmdbGet } from './tmdb';
import { languagePrefs } from '../audioLanguage';
import { languageByCode } from '$lib/i18n/languages';

type Local = { title: string | null; overview: string | null };
const kept = new Map<string, { at: number; value: Local | null }>();
const DAY = 24 * 60 * 60 * 1000;

/** Translate an English overview for sources whose metadata has no localized TMDB version. */
async function translatedOverview(text: string, language: string): Promise<Local | null> {
	const original = text.trim().slice(0, 4000);
	if (!original) return null;
	const key = `overview|${language}|${original}`;
	const before = kept.get(key);
	if (before && Date.now() - before.at < DAY) return before.value;
	const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(language)}&dt=t&q=${encodeURIComponent(original)}`;
	const asked = fetch(url, { signal: AbortSignal.timeout(3000) })
		.then(async (r) => {
			if (!r.ok) return null;
			const data = (await r.json()) as unknown;
			const segments = Array.isArray(data) && Array.isArray(data[0]) ? data[0] : [];
			const value = segments.map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : '')).join('').trim();
			return value ? ({ title: null, overview: value } satisfies Local) : null;
		})
		.catch(() => null);
	const value = await Promise.race([asked, new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000).unref?.())]);
	if (value) kept.set(key, { at: Date.now(), value });
	if (kept.size > 500) kept.delete(kept.keys().next().value!);
	return value;
}

/** The profile's language version of a title ("movie:550", "tv:61550"), or null (English, off, or none).
 * TMDB gives its own local titles/descriptions. For other sources (anime, manga metadata) the overview
 * is machine-translated and cached for a day; any failure simply leaves the original English visible. */
export async function localizedTitle(source: string, id: string, originalOverview?: string | null): Promise<Local | null> {
	const prefs = languagePrefs();
	const language = languageByCode(prefs.app);
	if (!language || language.code === 'en' || !prefs.titles) return null;
	if (source !== 'tmdb') {
		return originalOverview ? translatedOverview(originalOverview, language.code) : null;
	}
	const [type, number] = id.split(':');
	if ((type !== 'movie' && type !== 'tv') || !/^\d+$/.test(number ?? '')) return null;
	const key = `${language.tmdb}|${type}|${number}`;
	const before = kept.get(key);
	if (before && Date.now() - before.at < DAY) return before.value;
	// At most 1.5 s: the page doesn't wait longer than that for words it already has in English.
	const asked = tmdbGet<{ title?: string; name?: string; overview?: string }>(`/${type}/${number}`, { language: language.tmdb });
	const data = await Promise.race([asked, new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500))]);
	const value = data ? { title: (data.title ?? data.name ?? '').trim() || null, overview: (data.overview ?? '').trim() || null } : null;
	if (data) kept.set(key, { at: Date.now(), value });
	if (kept.size > 500) kept.delete(kept.keys().next().value!);
	return value;
}
