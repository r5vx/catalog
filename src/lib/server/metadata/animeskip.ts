/**
 * Intro, recap and credits from Anime Skip (anime-skip.com): the community database behind its
 * Crunchyroll browser extension, a second source beside AniSkip (skiptimes.ts). It covers shows
 * AniSkip is thin on (all of Re:Zero, Frieren, most of Bleach).
 *
 * Each episode is a list of where each part starts ("Intro" at 93 s, "Canon" at 183 s…), timed
 * on Crunchyroll's copy, whose length comes with it: the times are only used on a file within
 * 30 s of that length, so another cut never gets them.
 *
 * Its API allows 60 requests a minute for this client ID. A show's episodes come in one request
 * (after one search), kept for a day, so watching costs two requests a show a day at most.
 */
import { getOrderCache, saveOrderCache } from '../db/queries';
import { askAniList } from './anilistNodes';
import { animeSkipParts } from '../../skipChoice';
import type { SkipSegment } from './skiptimes';

const API = 'https://api.anime-skip.com/graphql';
/** Catalog's own client ID (the owner's anime-skip.com account). */
const CLIENT_ID = 'MRbi2djb4SaLMQbv0qishy9ELZSmO894';
const DAY = 24 * 60 * 60 * 1000;

type Stamp = { at: number; type: { name: string } | null };
type Episode = { season: string | null; number: string | null; absoluteNumber: string | null; baseDuration: number | null; timestamps: Stamp[] };
type ShowHit = { id: string; name: string; originalName: string | null; externalLinks?: { service?: string | null; serviceId?: string | null }[] | null };

const normalize = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
/** "Season 2", "Part 1", "2nd Season", "Cour 2": the same franchise carrying on, not a remake. */
const SEASON_MARK = /\b(?:season|part|cour)\s*\d+\b|\b\d+(?:st|nd|rd|th)\s+season\b/i;

/** A title without its year in brackets or a season/part/cour marker, normalized to compare names. */
const bareName = (name: string) => normalize(name.replace(/\(\d{4}\)/g, ' ').replace(SEASON_MARK, ' '));
/** "Hunter x Hunter (2011)" names its year when its name carries one. */
const yearInName = (name: string | null | undefined) => {
	const found = name ? /\((\d{4})\)/.exec(name) : null;
	return found ? Number(found[1]) : null;
};

/**
 * The year each AniList entry began, for Anime Skip shows linked to one. Two shows with one name
 * (Hunter x Hunter 1999 and 2011) are told apart by it. Missing when AniList doesn't answer.
 */
async function anilistYears(ids: number[]): Promise<Map<number, number>> {
	const out = new Map<number, number>();
	const unique = [...new Set(ids)].filter((id) => Number.isInteger(id) && id > 0).slice(0, 50);
	if (!unique.length) return out;
	const answer = await askAniList<{ Page?: { media?: { id: number; startDate?: { year?: number | null } | null }[] } }>(
		'query($ids: [Int]) { Page(page: 1, perPage: 50) { media(id_in: $ids, type: ANIME) { id startDate { year } } } }',
		{ ids: unique },
		{ ms: 8000 }
	).catch(() => null);
	for (const media of answer?.Page?.media ?? []) if (media?.id && media.startDate?.year) out.set(media.id, media.startDate.year);
	return out;
}

async function ask<T>(query: string, variables: Record<string, unknown>): Promise<T | null> {
	try {
		const resp = await fetch(API, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'X-Client-ID': CLIENT_ID },
			body: JSON.stringify({ query, variables }),
			signal: AbortSignal.timeout(8000)
		});
		if (!resp.ok) return null;
		const body = (await resp.json()) as { data?: T; errors?: unknown };
		return body.errors ? null : (body.data ?? null);
	} catch {
		return null;
	}
}

/**
 * Every episode of every Anime Skip show named like `title` (one show can be listed a few times:
 * Re:Zero is, by season). Kept a day; null when Anime Skip couldn't be asked.
 */
async function episodesFor(title: string, year = ''): Promise<Episode[] | null> {
	const key = `animeskip|${normalize(title)}|${year}`;
	const kept = getOrderCache(key);
	if (kept && Date.now() - kept.at < DAY) return kept.value as Episode[];
	// Three questions about the same episode run side by side (times, mixed marks, cut check):
	// share the one lookup so Anime Skip is asked once, not three times.
	const pending = loadingEpisodes.get(key);
	if (pending) return pending;
	const work = loadEpisodes(title, year, key, kept).finally(() => loadingEpisodes.delete(key));
	loadingEpisodes.set(key, work);
	return work;
}
const loadingEpisodes = new Map<string, Promise<Episode[] | null>>();

async function loadEpisodes(title: string, year: string, key: string, kept: { value: unknown; at: number } | undefined): Promise<Episode[] | null> {
	const found = await ask<{ searchShows: ShowHit[] }>(
		'query($s: String!) { searchShows(search: $s, limit: 10) { id name originalName externalLinks { service serviceId } } }',
		{ s: title }
	);
	if (!found) return (kept?.value as Episode[] | undefined) ?? null;
	// Named the show, give or take a season or a year in brackets: "Re:ZERO . Season 2" is the same
	// show, another one that merely starts the same isn't.
	const wanted = bareName(title);
	let shows = found.searchShows.filter((s) => [s.name, s.originalName].some((n) => n && bareName(n) === wanted));
	// Same name, another show: keep the one that began in this year, plus its own later seasons
	// (marked Season/Part/Cour); drop a remake from another year (Hunter x Hunter 2011 for 1999).
	const asked = Number(year) || 0;
	if (asked && shows.length) {
		const anilistIdOf = (s: ShowHit) => Number((s.externalLinks ?? []).find((l) => /anilist\.co$/i.test(String(l.service ?? '')))?.serviceId ?? 0);
		const links = shows.map(anilistIdOf).filter((id) => Number.isInteger(id) && id > 0);
		const began = await anilistYears(links);
		shows = shows.filter((s) => {
			if (SEASON_MARK.test(s.name ?? '') || SEASON_MARK.test(s.originalName ?? '')) return true;
			const anilistId = anilistIdOf(s);
			const startYear = (Number.isInteger(anilistId) && began.get(anilistId)) || yearInName(s.name) || yearInName(s.originalName) || null;
			return startYear === null || Math.abs(startYear - asked) <= 1;
		});
	}
	const episodes: Episode[] = [];
	for (const show of shows.slice(0, 3)) {
		const answer = await ask<{ findEpisodesByShowId: Episode[] }>(
			'query($id: ID!) { findEpisodesByShowId(showId: $id) { season number absoluteNumber baseDuration timestamps { at type { name } } } }',
			{ id: show.id }
		);
		// (Not answered for one of them: what's here for now, kept once they all are.)
		if (!answer) return (kept?.value as Episode[] | undefined) ?? (episodes.length ? episodes : null);
		episodes.push(...answer.findEpisodesByShowId.filter((e) => e.timestamps?.length));
	}
	saveOrderCache(key, episodes, Date.now());
	return episodes;
}

/** The episodes matching the player's numbering (season/episode first, then the overall count). */
function candidatesFor(episodes: Episode[], season: number, episode: number, overall: number): Episode[] {
	const n = (v: string | null) => (v === null ? NaN : Number(v));
	return [
		...episodes.filter((e) => n(e.season) === season && n(e.number) === episode),
		...episodes.filter((e) => n(e.absoluteNumber) === overall || (n(e.number) === overall && (e.season === null || n(e.season) === 1)))
	];
}

const cutFits = (e: Episode, duration: number) => Boolean(e.baseDuration) && Math.abs(e.baseDuration! - duration) <= 30;

/**
 * Whether Anime Skip knows this episode only for another length of copy: 'other' means its
 * times are for a different cut (KickAssAnime's 25:16 Bleach against Anime Skip's 24:30 one),
 * so cut-unaware database times must not be used for the copy playing.
 */
export async function animeSkipCut(title: string, season: number, episode: number, overall: number, duration: number, year = ''): Promise<'match' | 'other' | 'none'> {
	const episodes = await episodesFor(title, year);
	if (!episodes?.length) return 'none';
	const candidates = candidatesFor(episodes, season, episode, overall);
	if (!candidates.length) return 'none';
	if (candidates.some((e) => cutFits(e, duration))) return 'match';
	return candidates.some((e) => Boolean(e.baseDuration)) ? 'other' : 'none';
}

/**
 * The skippable parts of one episode, as Anime Skip has them. `season`/`episode`: the player's
 * numbering; `overall`: counted from the show's first episode (Crunchyroll often numbers that way).
 * `duration`: the real file's length in seconds.
 */
export async function animeSkipTimes(title: string, season: number, episode: number, overall: number, duration: number, year = ''): Promise<SkipSegment[]> {
	const episodes = await episodesFor(title, year);
	if (!episodes?.length) return [];
	// Timed against this cut (or one within 30 s of it): other cuts' times would be off.
	const match = candidatesFor(episodes, season, episode, overall).find((e) => cutFits(e, duration));
	if (!match) return [];
	return partsOf(match, duration);
}

/**
 * Which kinds of part have the story going on over the song in this episode, in any cut ("Mixed
 * Credits"). That's the episode, not the cut: a copy a minute shorter has the same scene under its
 * ending (Re:Zero S2E16: Anime Skip has it at 29:30, IntroDB's plain outro fits a 28:33 copy).
 */
export async function animeSkipMixed(title: string, season: number, episode: number, overall: number, year = ''): Promise<SkipSegment['type'][]> {
	const episodes = await episodesFor(title, year);
	if (!episodes?.length) return [];
	const candidates = candidatesFor(episodes, season, episode, overall);
	const kinds = new Set<SkipSegment['type']>();
	for (const e of candidates) for (const s of partsOf(e, e.baseDuration ?? 0)) if (s.mixed) kinds.add(s.type);
	return [...kinds];
}

function partsOf(match: Episode, duration: number): SkipSegment[] {
	// "Mixed Credits": the story goes on over the ending song (Re:Zero S2E16). A duplicate stamp
	// of the same kind keeps its mixed mark and the part runs on to the next other kind
	// (skipChoice.ts animeSkipParts).
	return animeSkipParts(match.timestamps, match.baseDuration, duration);
}
