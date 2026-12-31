import { expandedSeriesName, releaseParts } from '../release';
import type { ShowStart } from '../episodeList.svelte';
import type { Place } from '../progress';
import { tmdbGet } from './metadata/tmdb';
import { fetchDetails } from './metadata/details';
import { tmdbShow } from './combinedEpisodes';
import { catalogSeason, tmdbSeasonOf } from './episodeOrder';
import { getOrderCache, saveOrderCache } from './db/queries';
import { realDates } from './releaseDates';

/**
 * A show's seasons and episodes for the TV's title screen, from TMDB — the same numbering the
 * player's episode list uses, so picking one there opens that episode. Nothing here asks
 * Showbox, so looking through shows costs it nothing.
 */

export type TvSeason = { number: number; name: string; count: number; year: number | null };

const yearOf = (date: string | null | undefined) => Number(date?.slice(0, 4)) || null;
export type TvEpisode = {
	episode: number;
	name: string;
	still: string | null;
	airDate: string | null;
	runtime: number | null;
	overview: string | null;
};

const DAY = 24 * 60 * 60 * 1000;

function saved<T>(key: string, maxAge: number): T | undefined {
	const hit = getOrderCache(key);
	return hit && Date.now() - hit.at < maxAge ? (hit.value as T) : undefined;
}

/** Specials (season 0) after the last season, the rest in order. */
const specialsLast = (a: { number: number }, b: { number: number }) => Number(a.number === 0) - Number(b.number === 0) || a.number - b.number;
const catalogSeasons = (showId: number, seasons: TvSeason[]) => seasons.flatMap((season) => {
	const number = catalogSeason(showId, season.number);
	return number === null || number < 0 || season.count <= 0 ? [] : [{ ...season, number }];
}).sort(specialsLast);

/**
 * The show on TMDB and its seasons, Specials (OVAs, films, extras) last. For a TMDB title its id;
 * for anime, by name. (Specials were left out: they could only be had from the player, 2026-11-15.)
 */
export async function showSeasons(source: string, id: string, title: string, year?: number | string | null): Promise<{ showId: number; seasons: TvSeason[] } | null> {
	if (source === 'tmdb') {
		const showId = Number(id.replace(/^tv:/, ''));
		if (!id.startsWith('tv:') || !showId) return null;
		const key = `tv-seasons2|${showId}`;
		let seasons = saved<TvSeason[]>(key, DAY);
		if (!seasons) {
			type Details = { seasons?: { season_number: number; name: string; episode_count: number; air_date?: string | null }[] };
			const details = await tmdbGet<Details>(`/tv/${showId}`);
			if (!details) return null;
			seasons = (details.seasons ?? []).map((s) => ({ number: s.season_number, name: s.name, count: s.episode_count, year: yearOf(s.air_date) }));
			saveOrderCache(key, seasons, Date.now());
		}
		return { showId, seasons: catalogSeasons(showId, seasons) };
	}
	// AniList's id and year tell two same-named shows apart (Hunter x Hunter 1999 and 2011): without
	// the year the name alone found the remake's TMDB show. Ask AniList when the caller had none.
	let wantedYear = year === null || year === undefined ? '' : String(year).trim();
	if (!wantedYear && source === 'anilist') {
		const details = await fetchDetails('anilist', id.replace(/^anilist:/, '')).catch(() => null);
		if (details?.year) wantedYear = String(details.year);
	}
	const show = await tmdbShow(title, wantedYear).catch(() => null);
	if (!show) return null;
	return {
		showId: show.id,
		seasons: catalogSeasons(show.id, show.seasons.map((s) => ({ ...s, year: yearOf(s.airDate) })))
	};
}

/**
 * Pictures for episodes TMDB has no still of: the show's own backdrops, a different one each (in
 * turn). Silver Fang Legend Weed has no still for any of its 26 episodes, and its list was all
 * grey boxes (2026-11-15). Empty when the show has none either.
 */
export async function showBackdrops(showId: number): Promise<string[]> {
	const key = `show-backdrops|${showId}`;
	const known = saved<string[]>(key, 7 * DAY);
	if (known?.length) return known;
	type Images = { backdrops?: { file_path: string }[] };
	const images = await tmdbGet<Images>(`/tv/${showId}/images`, { include_image_language: 'null,en,ja' });
	const paths = (images?.backdrops ?? []).map((b) => b.file_path).slice(0, 30);
	if (!paths.length) {
		const show = await tmdbGet<{ backdrop_path?: string | null }>(`/tv/${showId}`);
		if (show?.backdrop_path) paths.push(show.backdrop_path);
	}
	const pictures = paths.map((path) => `https://image.tmdb.org/t/p/w300${path}`);
	if (pictures.length) saveOrderCache(key, pictures, Date.now());
	return pictures;
}

/** One season's episodes, with their pictures. */
export async function seasonEpisodes(showId: number, season: number): Promise<TvEpisode[]> {
	return tmdbSeasonEpisodes(showId, tmdbSeasonOf(showId, season));
}

export async function tmdbSeasonEpisodes(showId: number, season: number): Promise<TvEpisode[]> {
	// ("tv-season3": lists kept before every season counted from 1, countFromOne in tmdb.ts.)
	const key = `tv-season3|${showId}|${season}`;
	const known = saved<TvEpisode[]>(key, DAY);
	if (known?.length) return realDates(showId, season, known);
	type Episode = {
		episode_number: number;
		name: string;
		still_path: string | null;
		air_date: string | null;
		runtime: number | null;
		overview: string | null;
	};
	const data = await tmdbGet<{ episodes?: Episode[] }>(`/tv/${showId}/season/${season}`);
	if (!data) return [];
	const episodes = (data.episodes ?? []).map((e) => ({
		episode: e.episode_number,
		name: e.name,
		still: e.still_path ? `https://image.tmdb.org/t/p/w300${e.still_path}` : null,
		airDate: e.air_date,
		runtime: e.runtime,
		overview: e.overview || null
	}));
	if (episodes.some((e) => !e.still)) {
		const backdrops = await showBackdrops(showId).catch(() => []);
		let turn = 0;
		if (backdrops.length) for (const e of episodes) if (!e.still) e.still = backdrops[turn++ % backdrops.length];
	}
	if (episodes.length) saveOrderCache(key, episodes, Date.now());
	return realDates(showId, season, episodes);
}

/* ------------------------------------------------ the player's own list, kept */

/** A show's episode list as the player numbers it, for the TV's title page (/api/tv/player-episodes). */
export type PlayerList = {
	title: string;
	tmdbId?: number;
	retryIn?: number;
	/** Showbox's own list (its seasons), not another source's numbering. Unset on lists kept before 2026-11-23. */
	fromShowbox?: boolean;
	/** Its specials are numbered as TMDB does (sources/specials.ts, 2026-12-15). Those of a list kept before aren't used. */
	arranged?: boolean;
	seasons: { number: number; count: number }[];
	episodes: PlayerEpisode[];
};
/** A special also has its own name, picture and length (minutes), and the film it's part of where TMDB has it as one. */
export type PlayerEpisode = { season: number; episode: number; available: boolean; airDate: string | null; name?: string; still?: string | null; runtime?: number | null; film?: number };

/** A complete list is kept this long (looked up again in the background each visit). */
const PLAYER_LIST_KEPT = 60 * 24 * 60 * 60 * 1000;

const playerListKey = (label: string, requestedYear: string) => {
	const { title, year } = releaseParts(label, requestedYear);
	return `tv-episodes2|${title.toLowerCase()}|${year}`;
};

export function keptPlayerList(title: string, year: string): { list: PlayerList; at: number } | null {
	const kept = getOrderCache(playerListKey(title, year));
	if (!kept || Date.now() - kept.at >= PLAYER_LIST_KEPT) return null;
	const list = kept.value as PlayerList;
	if (!list?.title || expandedSeriesName(title, list.title)) return null;
	// (Their old numbers would open another special now.)
	if (!list.arranged) {
		return { list: { ...list, retryIn: 10, seasons: list.seasons.filter((s) => s.number > 0), episodes: list.episodes.filter((e) => e.season > 0) }, at: kept.at };
	}
	return { list, at: kept.at };
}

export function keepPlayerList(title: string, year: string, list: PlayerList): void {
	saveOrderCache(playerListKey(title, year), list, Date.now());
}

/**
 * What a title's page opens its episode list with (src/lib/episodeList.svelte.ts): on the season being watched, or for an
 * anime season's own entry the season that came out that year. `title`: the name it plays under.
 */
export function showStart(
	show: { showId: number; seasons: TvSeason[] } | null,
	{ source, title, year, continuing }: { source: string; title: string; year: number | null; continuing: (Place & { done?: boolean }) | null }
): ShowStart | null {
	if (!show?.seasons.length) return null;
	const has = (season: number | undefined) => show.seasons.some((s) => s.number === season);
	const sameYear = source === 'anilist' ? show.seasons.find((s) => s.year === year)?.number : undefined;
	const playYear = String(year ?? '');
	return {
		// (Never on Specials, season 0, unless one is being watched: the page opened on them, 2026-11-15.)
		show: { ...show, season: continuing && has(continuing.season) ? continuing.season : sameYear || show.seasons[0].number },
		playTitle: title,
		playYear,
		keptList: keptPlayerList(title, playYear)?.list ?? null,
		continuing: continuing && { season: continuing.season, episode: continuing.episode, done: Boolean(continuing.done) }
	};
}
