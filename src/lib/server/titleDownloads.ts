/**
 * Downloads from a title's page, without opening the player: a film, one season, or a whole show
 * (owner, 2026-11-06). The title is looked up as the player would (`/api/watch/resolve`), each
 * episode's copy picked here, and every one goes into the download queue (downloads.ts), which
 * fetches them one at a time.
 *
 * The copy is the one that would play (copyChoice.ts), of the ones Catalog downloads: never Showbox's
 * (it would use up Febbox's daily allowance).
 *
 * Captions, in the language of whoever asked, are fetched when each download's turn comes (downloads.ts
 * `fetchCaptions`), never all at once: ~350 subtitle downloads in a row once blocked the owner's address
 * at OpenSubtitles for a day. They aren't timed yet; playing a download times them to its sound.
 */
import { bestCopy, inWantedAudio } from '$lib/copyChoice';
import { subtitleLanguages } from '$lib/i18n/languages';
import { ownFetch } from './ownFetch';
import { languagePrefs, subtitleLanguageName } from './audioLanguage';
import { startDownload } from './downloads';
import { findDownload } from './db/queries';
import { choosingFor, lastCopyOf } from './likelyCopy';
import { parseAniwaveShareKey } from './sources/aniwave';
import { parseHianimeShareKey } from './sources/hianime';
import { parseVidriftShareKey } from './sources/vidrift';
import { parseMovyShareKey } from './sources/movy';
import { parseVidfastShareKey } from './sources/vidfast';
import { parseLocShareKey } from './sources/libraryOfCongress';
import type { FileOption } from './showbox';
import type { EpisodeList } from './combinedEpisodes';
import { releaseParts } from '../release';

/** A copy Catalog downloads: another source's than Showbox's. */
export function downloadable(file: FileOption): boolean {
	const key = file.shareKey ?? '';
	if (!file.source || !key) return false;
	// (The Library of Congress offers its films for download; NFB and ARTE don't allow it.)
	return Boolean(parseLocShareKey(key) || parseAniwaveShareKey(key) || parseHianimeShareKey(key) || parseVidriftShareKey(key) || parseMovyShareKey(key) || parseVidfastShareKey(key));
}

/** The title asked about, as its page has it. `dub`: this device starts anime in English (Settings → Playback). */
export type AskedTitle = { title: string; type: 'tv' | 'movie'; year: string; tmdb: string; dub: boolean };

type Found = { title: string; type: 'tv' | 'movie'; tmdbId?: number; files?: FileOption[]; episodes?: EpisodeList; posterUrl?: string; error?: string };

/** The title's copies, and `pick`: the one to download of a film or an episode. */
async function lookUp({ title: rawTitle, type, year: rawYear, tmdb, dub }: AskedTitle) {
	// The downloads page can hand a dated show as "Show (2024)": lookup, show audio and last copy use the bare title, as resolve does.
	const { title, year: releaseYear } = releaseParts(rawTitle, rawYear);
	const year = releaseYear || rawYear;
	const found: Found | null = await ownFetch(`/api/watch/resolve?${new URLSearchParams({ title: rawTitle, type, year: rawYear, tmdb, nostream: '1' })}`)
		.then((r) => (r.ok ? r.json() : null))
		.catch(() => null);
	if (!found || found.error) return null;
	const id = found.tmdbId ?? 0;
	const how = await choosingFor(title, type, year, { id, last: type === 'tv' ? lastCopyOf(title, year, id, false) : null, dub });
	const pick = (files: FileOption[]) => {
		const rule = how(files);
		const heardIn = (some: FileOption[]) => inWantedAudio(some, rule.languages, rule.original, rule.heard);
		const { files: own, language } = heardIn(files.filter(downloadable));
		// Another dub than the one wanted isn't downloaded in its place, when only Showbox has that one.
		if (language !== rule.original && language !== heardIn(files).language) return null;
		// (HEVC, which not every phone and TV plays, only where there's nothing else.)
		const copy = bestCopy(own, rule) ?? own[0];
		const pickedLanguage = language || copy?.audio || '';
		return copy ? { copy, language: pickedLanguage, dub: Boolean(rule.anime && pickedLanguage === 'English') } : null;
	};
	return { ...found, id, pick };
}

type TitleEpisode = { season: number; episode: number; can: boolean; already: boolean };
/** `captions`: the language they'd come in ("English"). */
export type TitleDownloads =
	| { found: false }
	| { found: true; type: 'movie'; captions: string; can: boolean; already: boolean }
	| { found: true; type: 'tv'; captions: string; episodes: TitleEpisode[] };

/** What a title's page can offer to download: the film, or each episode (can it, already in Downloads). */
export async function titleDownloads(asked: AskedTitle): Promise<TitleDownloads> {
	const found = await lookUp(asked);
	if (!found) return { found: false };
	const captions = subtitleLanguageName();
	if (found.type !== 'tv') {
		const already = Boolean(findDownload('film', found.title, asked.year, 0, 0, null));
		return { found: true, type: 'movie', captions, can: Boolean(found.pick(found.files ?? [])), already };
	}
	return {
		found: true,
		type: 'tv',
		captions,
		episodes: (found.episodes?.episodes ?? [])
			.filter((ep) => ep.season > 0 && ep.available !== false)
			.sort((a, b) => a.season - b.season || a.episode - b.episode)
			.map(({ season, episode, files }) => ({
				season,
				episode,
				can: Boolean(found.pick(files)),
				already: Boolean(findDownload('episode', found.title, asked.year, season, episode, null))
			}))
	};
}

export type TitleAsk = AskedTitle & {
	poster: string | null;
	/** Which episodes ("season:episode"); null for a film. */
	episodes: string[] | null;
	/** The picture's height wanted (0: the best there is). */
	height: number;
	captions: boolean;
};

/** Puts a film or the episodes asked into the download queue. How many went in, and how many couldn't. */
export async function downloadTitle(ask: TitleAsk): Promise<{ added: number; already: number; none: number } | null> {
	const found = await lookUp(ask);
	if (!found) return null;
	const languages = subtitleLanguages(languagePrefs());
	const count = { added: 0, already: 0, none: 0 };
	const put = (kind: 'film' | 'episode', files: FileOption[], season = 0, episode = 0, episodeName: string | null = null) => {
		const picked = found.pick(files);
		if (!picked) {
			count.none += 1;
			return;
		}
		const { already } = startDownload({
			kind,
			title: found.title,
			year: ask.year,
			season,
			episode,
			episodeName,
			poster: ask.poster || found.posterUrl || null,
			source: picked.copy.source ?? '',
			shareKey: picked.copy.shareKey ?? null,
			fid: picked.copy.fid,
			replayId: null,
			replayVersion: null,
			height: ask.height,
			audio: `${picked.language}|`,
			subtitles: null,
			captions: ask.captions ? { languages, dub: picked.dub, tmdb: found.id } : null,
			estimate: 0
		});
		count[already ? 'already' : 'added'] += 1;
	};

	if (found.type !== 'tv') {
		put('film', found.files ?? []);
		return count;
	}
	const listed = found.episodes?.episodes ?? [];
	const wanted = listed
		.filter((ep) => ask.episodes?.includes(`${ep.season}:${ep.episode}`))
		.sort((a, b) => a.season - b.season || a.episode - b.episode);
	const names = new Map<number, Record<string, string>>();
	for (const { season } of wanted) if (!names.has(season)) names.set(season, await namesOf(found.title, found.id, season, listed));
	for (const ep of wanted) put('episode', ep.files, ep.season, ep.episode, ep.name ?? names.get(ep.season)?.[ep.episode] ?? null);
	return count;
}

/** A season's episode names from TMDB, counted into the player's list as the player does (it may split the show its own way). */
async function namesOf(title: string, id: number, season: number, listed: EpisodeList['episodes']): Promise<Record<string, string>> {
	const before = listed.filter((ep) => ep.season > 0 && ep.season < season).length;
	const count = listed.filter((ep) => ep.season === season).length;
	const params = new URLSearchParams({ title, season: String(season), before: String(before), count: String(count), tmdb: String(id || '') });
	return ownFetch(`/api/watch/episode-names?${params}`)
		.then((r) => (r.ok ? r.json() : {}))
		.catch(() => ({}));
}
