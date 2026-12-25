import type { LanguageCode } from '$lib/i18n/languages';
import { toSrt } from '$lib/subtitleFormats';
import type { DownloadRow } from './db/queries';
import { ownFetch } from './ownFetch';
import { cuesOf, subtitlesToTry, toVtt, type SubtitleOption } from './rokuCaptions';

/** Captions to fetch with a download: the languages wanted, best first, whether it's an anime's English dub (its own follow the dub's words), and TMDB's number. */
export type CaptionsAsk = { languages: LanguageCode[]; dub: boolean; tmdb: number };

/**
 * Captions for a download asked from a title's page, as SRT: the ones a TV's player would start with, but for
 * signs-only ones. Not timed yet; playing the download times them to its sound.
 */
export async function fetchCaptions(row: DownloadRow): Promise<string | null> {
	const { languages, dub, tmdb }: CaptionsAsk = row.captions ? JSON.parse(row.captions) : { languages: ['en'], dub: false, tmdb: 0 };
	const place: Record<string, string> = row.kind === 'episode' ? { season: String(row.season), episode: String(row.episode) } : {};
	const ask = <T>(path: string, params: Record<string, string>): Promise<T | null> =>
		ownFetch(`${path}?${new URLSearchParams({ ...params, ...place })}`)
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
	const list = await ask<SubtitleOption[]>('/api/watch/subtitles', {
		title: row.title, type: row.kind === 'episode' ? 'tv' : 'movie', year: row.year, tmdb: String(tmdb || ''),
		share: row.shareKey ?? '', language: languages[0], audio: dub ? 'dub' : ''
	});
	const said = (list ?? []).filter((s) => !s.check && !/\b(signs?|forced)\b/i.test(`${s.language} ${s.fileName}`));
	// (An empty or broken file goes to the next.)
	for (const sub of subtitlesToTry(said, languages)) {
		const file = await ask<{ content: string; partial?: boolean }>('/api/watch/subtitle-content', { url: sub.url, show: row.title, lang: sub.lang ?? '' });
		if (!file?.content || file.partial) continue;
		if (/-->/.test(file.content) && !/^\s*WEBVTT/.test(file.content)) return file.content;
		// An anime's official ones are .ass files: passed over until 2026-12-23, so anime mostly came without any.
		const cues = cuesOf(toVtt(file.content));
		if (cues.length) return toSrt(cues.map(({ s, e, t }) => ({ start: s, end: e, text: t })));
	}
	return null;
}
