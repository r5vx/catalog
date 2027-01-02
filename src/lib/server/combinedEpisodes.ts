/**
 * One episode list per show, numbered the way TMDB numbers it.
 *
 * Showbox sometimes splits a show in two: JoJo's Bizarre Adventure has seasons 1–6 so far, and
 * a separate "Steel Ball Run: JoJo's Bizarre Adventure" entry that is ahead on season 6 (TMDB
 * names season 6 "STEEL BALL RUN"). This finds those other entries and slots their episodes into
 * the main list, so the show is one list and the newest episodes are in it.
 *
 * An entry only joins when TMDB agrees it's the same show: a season of the show has its name,
 * or TMDB's search for it finds the same show. "Four Knights of the Apocalypse" starts with
 * "The Seven Deadly Sins" but is its own show on TMDB, so it stays out.
 *
 * Episodes TMDB lists that no entry has yet are added greyed out ("not on Showbox" or, if
 * they haven't aired, the date they air), so a season shows as it really is. Specials
 * (season 0) come last, and only when at least one of them can be played.
 *
 * Each episode carries the share it plays from; the main entry's is left off.
 * Later, other sources can fill episodes in the same way.
 */
import { tmdbGet } from './metadata/tmdb';
import { catalogSeason, malChainEpisodeOf, overlappingSeasonSlots } from './episodeOrder';
import { normalizeTitle, withoutQualifier } from './metadata/types';
import {
	searchShowbox,
	getFebboxLink,
	extractShareKey,
	listEpisodes,
	resolveSlugId,
	type EpisodeInfo,
	type FileOption,
	type ShowboxResult,
	type ShowboxAsk
} from './showbox';
import { getOrderCache, saveOrderCache } from './db/queries';
import { animeggSeriesFiles } from './sources/animegg';
import { animeggFiles } from '../animegg';
import { noAnswerSince, noteNoAnswer } from './noAnswer';
import { aniwaveFiles, animeSeriesStarts, episodesBefore, hianimeFiles, kaaFiles, anipmFiles, animesugeFiles, fanymeFiles, anidreamFiles, type AnimeCopies } from './sources';
import { arrangeSpecials, specialsAtTheEnd } from './sources/specials';
import { vidriftCopies } from './sources/vidrift';
import { archiveSeriesFiles } from './sources/archive';
import { realDates } from './releaseDates';
import { movyCopy } from './sources/movy';
import { expandedSeriesName, releaseParts, seriesHit, type SeriesHit } from '../release';
import { confirmedVidfast, vidfastShareKey } from './sources/vidfast';
import { confirmedRive } from './sources/rive';
import { confirmedHydrahd } from './sources/hydrahd';
import { debridCopies, debridSetting } from './sources/debrid';
import { addonCopies, savedAddons } from './sources/addons';
import { sourceHasNot } from './sourceAnswers';
import { tmdbSeasonEpisodes } from './tvEpisodes';
import { nyaaCopy, nyaaOn } from './sources/nyaa';
import { channelFiles, handLinksChanged } from './sources/channels';
import { xumoFiles, withXumo } from './sources/xumo';
import { plexFiles, withPlex } from './sources/plex';
import { plutoFiles, withPluto } from './sources/pluto';
import { tubiFiles, withTubi } from './sources/tubi';
import { nfbFiles } from './sources/nfb';
import { arteFiles } from './sources/arte';
import { timed, type ResolveTiming } from './resolveTiming';
import { warmMalEpisodeLookup } from './metadata/skiptimes';

/**
 * 7Movies', Movy's and Vidfast's copies of a film or episode, listed by its TMDB id without asking
 * them, except a source's that said lately it hasn't got it: picked, those failed at once
 * (sourceAnswers.ts). Shared with the film list (routes/api/watch/resolve).
 */
export function unasked(what: { type: 'tv' | 'movie'; id: number; season: number; episode: number }) {
	return [
		// A debrid service's copies first, when one is set up (sources/debrid.ts): whoever pays
		// for one wants it played before the free sites.
		...debridCopies(what),
		// Then each Stremio addon's, in the order Settings → Services lists them (sources/addons.ts).
		...addonCopies(what),
		...(sourceHasNot('7Movies', what) ? [] : vidriftCopies(what)),
		...(sourceHasNot('Movy', what) ? [] : [movyCopy(what)]),
		...confirmedVidfast(what),
		...confirmedRive(what),
		...confirmedHydrahd(what)
	];
}

/**
 * Which debrid service and addons the copies above come from: a film or show's list kept from
 * before one was added or removed in Settings → Services is made again (routes/api/watch/resolve).
 */
export const unaskedSetup = () => `publisher-v12|${debridSetting()?.service ?? ''}|${savedAddons().map((a) => a.key).join(',')}|${nyaaOn() ? 'nyaa' : ''}|${handLinksChanged()}`;

export type ListedEpisode = EpisodeInfo & {
	/** A stable release identity when a later lookup changes the display order. */
	specialKey?: string;
	vidfastCandidate?: string;
	/** The share this episode plays from, when it isn't the main entry's. */
	shareKey?: string;
	/** False for an episode TMDB lists but no source has. */
	available?: boolean;
	/** Its name from another source (an OVA's own name in Specials), when TMDB's won't do. */
	name?: string;
	airDate?: string | null;
	/** A special's picture and length (minutes), and the film it's part of where TMDB has it as one (sources/specials.ts). */
	still?: string | null;
	runtime?: number | null;
	film?: number;
};

/** `partial`: other sources were too slow to wait for this time; they'll be ready next time. */
export type EpisodeList = { seasons: number[]; episodes: ListedEpisode[]; qualities: string[]; partial?: boolean; pendingSources?: string[] };

export type TmdbSeason = { number: number; name: string; count: number; airDate: string | null };
/** `anime`: Japanese or Chinese animation, the shows other sources are asked about. */
export type TmdbShow = { id: number; name: string; /** Its name in its own language (missing from answers kept before 4.16.1). */ original?: string; anime: boolean; poster: string | null; seasons: TmdbSeason[]; /** Its original language ("en", "ja", "zh"). */ language?: string };
/** Another Showbox entry for the same show, and the TMDB season its season 1 is. */
type Companion = { title: string; shareKey: string; firstSeason: number };

const DAY = 24 * 60 * 60 * 1000;

/* ------------------------------------------------ saved answers */

function saved<T>(key: string, maxAge: number): T | undefined {
	const hit = getOrderCache(key);
	return hit && Date.now() - hit.at < maxAge ? (hit.value as T) : undefined;
}

function save(key: string, value: unknown): void {
	saveOrderCache(key, value, Date.now());
}

/* ------------------------------------------------ TMDB */

export async function tmdbShow(title: string, year: string, selectedId = 0): Promise<TmdbShow | null> {
	({ title, year } = releaseParts(title, year));
	const nameKey = `tmdb-show5|${normalizeTitle(title)}|${year}`;
	const key = selectedId ? `tmdb-show-id2|${selectedId}` : nameKey;
	const known = saved<TmdbShow | null>(key, 3 * DAY) ?? saved<TmdbShow | null>(nameKey, 3 * DAY);
	if (known?.seasons?.length && (selectedId ? known.id === selectedId : !expandedSeriesName(title, known.name))) return known;

	let id = selectedId;
	if (!id) {
		const found = await tmdbGet<{ results: SeriesHit[] }>('/search/tv', {
			query: withoutQualifier(title),
			...(year ? { first_air_date_year: year } : {})
		});
		if (!found) return null;
		id = seriesHit(found.results, withoutQualifier(title), year)?.id ?? 0;
	}
	let show: TmdbShow | null = null;
	if (id) {
		type Season = { season_number: number; name: string; episode_count: number; air_date?: string | null };
		type Details = {
			name?: string;
			original_name?: string;
			original_language?: string;
			genres?: { id: number }[];
			poster_path?: string | null;
			seasons?: Season[];
		};
		const details = await tmdbGet<Details>(`/tv/${id}`);
		if (!details) return null;
		show = {
			id,
			name: details.name ?? title,
			original: details.original_name,
			// TMDB's "Animation" genre is 16. Chinese animation (donghua, e.g. Scissor Seven) uses the same
			// anime sources and specials as Japanese anime.
			anime: (details.original_language === 'ja' || details.original_language === 'zh') && (details.genres ?? []).some((g) => g.id === 16),
			language: details.original_language ?? '',
			poster: details.poster_path ? `https://image.tmdb.org/t/p/w342${details.poster_path}` : null,
			seasons: (details.seasons ?? []).map((s) => ({
				number: s.season_number,
				name: s.name,
				count: s.episode_count,
				airDate: s.air_date ?? null
			}))
		};
	}
	if (show?.seasons.length) save(key, show);
	return show;
}

/**
 * Whether an episode with TMDB air date `date` (YYYY-MM-DD, the US date) is out to watch: from
 * 06:00 UTC the day after, 2 AM in New York. Counting from the start of the air date in UTC put
 * it a day early: SVU S28E3 airs 22 October at 9 PM Eastern, and it was offered from the evening
 * before, when Movy answered with another episode's video.
 */
export function hasAired(date: string): boolean {
	const start = Date.parse(`${date}T00:00:00Z`);
	return Number.isFinite(start) && Date.now() >= start + 30 * 60 * 60 * 1000;
}

/** When each episode of a season airs, for the greyed-out ones. */
async function airDates(showId: number, season: number): Promise<Map<number, string | null>> {
	const key = `tmdb-airdates2|${showId}|${season}`;
	let list = saved<{ episode: number; airDate: string | null }[]>(key, DAY);
	if (!list?.length) {
		type Episode = { episode_number: number; air_date: string | null };
		const data = await tmdbGet<{ episodes?: Episode[] }>(`/tv/${showId}/season/${season}`);
		if (!data) return new Map();
		list = (data.episodes ?? []).map((e) => ({ episode: e.episode_number, airDate: e.air_date }));
		if (list.length) save(key, list);
	}
	return new Map((await realDates(showId, season, list)).map((e) => [e.episode, e.airDate]));
}

/* ------------------------------------------------ finding the other entries */

const words = (title: string) => normalizeTitle(withoutQualifier(title));

/** What a Showbox title adds to the main one: "Steel Ball Run: JoJo's Bizarre Adventure" → "steel ball run". */
function extraName(title: string, main: string): string {
	return words(title).replace(words(main), ' ').replace(/\s+/g, ' ').trim();
}

/** A season of the main show whose name is that extra part ("STEEL BALL RUN"). */
function seasonNamed(show: TmdbShow, extra: string): TmdbSeason | null {
	if (!extra) return null;
	return (
		show.seasons.find((s) => {
			const name = normalizeTitle(s.name);
			if (!name || /^season \d+$/.test(name) || name === 'specials') return false;
			return name === extra || name.includes(extra) || extra.includes(name);
		}) ?? null
	);
}

async function findCompanions(mainTitle: string, mainId: number, show: TmdbShow, main: EpisodeList): Promise<Companion[]> {
	const key = `companions|${mainId}`;
	const known = saved<Companion[]>(key, 3 * DAY);
	if (known) return known;

	const asked: ShowboxAsk = { silent: false };
	const results = await searchShowbox(mainTitle, asked);
	if (asked.silent) {
		noteNoAnswer('Showbox');
		return [];
	}
	const mainWords = words(mainTitle);
	const candidates = results
		.filter((r: ShowboxResult) => r.type === 'tv' && r.id !== mainId && words(r.title) !== mainWords)
		.filter((r) => ` ${words(r.title)} `.includes(` ${mainWords} `))
		.slice(0, 3);

	const companions: Companion[] = [];
	for (const candidate of candidates) {
		const extra = extraName(candidate.title, mainTitle);
		let season = seasonNamed(show, extra)?.number ?? null;

		if (season === null) {
			// Not named after a season: it joins only if TMDB files it under the same show,
			// as the first season the main entry is short of.
			const found = await tmdbGet<{ results: { id: number }[] }>('/search/tv', { query: withoutQualifier(candidate.title) });
			if (found?.results[0]?.id !== show.id) continue;
			const have = (n: number) => main.episodes.filter((e) => e.season === n).length;
			const last = Math.max(0, ...main.seasons);
			season = show.seasons.find((s) => s.number >= Math.max(1, last) && have(s.number) < s.count)?.number ?? null;
			if (season === null) continue;
		}

		let id = candidate.id;
		if (!id && candidate.slug) id = await resolveSlugId(candidate.slug, 'tv', asked);
		if (asked.silent) break;
		const link = id ? await getFebboxLink(id, 'tv', asked) : null;
		if (asked.silent) break;
		const shareKey = link ? extractShareKey(link) : null;
		if (shareKey) companions.push({ title: candidate.title, shareKey, firstSeason: season });
	}

	if (asked.silent) {
		noteNoAnswer('Showbox');
		return companions;
	}
	save(key, companions);
	return companions;
}

/* ------------------------------------------------ Showbox's own season numbering */

/** Where each TMDB season ends, counting every episode from the show's first. */
function tmdbSeasonEnds(show: TmdbShow): number[] {
	const ends: number[] = [];
	let total = 0;
	for (const s of show.seasons.filter((s) => s.number > 0).sort((a, b) => a.number - b.number)) {
		total += s.count;
		ends.push(total);
	}
	return ends;
}

/**
 * Showbox sometimes files episodes under their number in the whole series instead of in their
 * season: Black Clover's "season 1" holds S01E52 to S01E128, which are really seasons 2 and 3,
 * and its "season 4" holds S04E53 (season 2's episode 2). Those are moved to where they belong
 * (beside Showbox's own copy, when it has one) and each season's length is worked out.
 *
 * Only done when Showbox's seasons don't fit TMDB's anyway (one has more episodes than TMDB's
 * season of that number) and it's certain: Showbox's seasons must add up to exactly where one of
 * TMDB's seasons ends (Black Clover: 51 + 51 + 52 + 16 = 170, TMDB's one long season).
 *
 * Each later season's length is its own episodes, which run on from 1 with small gaps (an episode
 * Showbox lacks); one more than ten past the last of them is numbered from the series' start.
 * Season 1's length is its own run when that adds up; otherwise it's what's left of TMDB's total
 * (Black Clover's season 1 folder holds the whole series: everything past 51 belongs later).
 *
 * Returns each Showbox season's length, or null when nothing was moved.
 */
function wholeSeriesNumbers(episodes: ListedEpisode[], show: TmdbShow): Map<number, number> | null {
	const seasons = [...new Set(episodes.map((e) => e.season))].filter((n) => n > 0).sort((a, b) => a - b);
	if (seasons[0] !== 1) return null;
	const own = (n: number) => episodes.filter((e) => e.season === n);
	const tooLong = seasons.some((n) => own(n).length > (show.seasons.find((s) => s.number === n)?.count ?? 0));
	if (!tooLong) return null;

	const lengths = new Map<number, number>();
	for (const n of seasons) {
		let run = 0;
		for (const e of own(n).sort((a, b) => a.episode - b.episode)) {
			if (e.episode - run > 10) break;
			run = e.episode;
		}
		lengths.set(n, run);
	}

	const ends = tmdbSeasonEnds(show);
	const sum = () => [...lengths.values()].reduce((a, b) => a + b, 0);
	if (!ends.includes(sum())) {
		const later = sum() - lengths.get(1)!;
		const end = ends.find((e) => e > later);
		const first = own(1);
		// Season 1 must really hold the later episodes: most of the series is in it.
		if (!end || first.length < (end * 2) / 3) return null;
		lengths.set(1, end - later);
	}
	const total = sum();
	if (!ends.includes(total)) return null;

	const strays = episodes.filter((e) => e.season > 0 && e.episode > lengths.get(e.season)!);
	if (!strays.length || strays.some((e) => e.episode > total)) return null;

	// Where each of Showbox's seasons begins, counting from the first episode.
	const before = new Map<number, number>();
	let passed = 0;
	for (const n of seasons) {
		before.set(n, passed);
		passed += lengths.get(n)!;
	}

	for (const stray of strays) {
		const season = [...seasons].reverse().find((n) => before.get(n)! < stray.episode)!;
		const episode = stray.episode - before.get(season)!;
		episodes.splice(episodes.indexOf(stray), 1);
		const there = episodes.find((e) => e.season === season && e.episode === episode && e.shareKey === stray.shareKey);
		if (there) {
			const fids = new Set(there.files.map((f) => f.fid));
			there.files = [...there.files, ...stray.files.filter((f) => !fids.has(f.fid))];
		} else {
			episodes.push({ ...stray, season, episode });
		}
	}
	return lengths;
}

/**
 * Moves another source's episodes (by TMDB season and episode) onto Showbox's seasons by
 * counting every episode from the show's first. Only when it's certain: each of Showbox's
 * seasons must begin exactly where one of Aniwave's series begins (Re:Zero's Showbox season 2
 * begins at episode 26, where Aniwave's second series does), or Showbox's seasons must add up
 * to exactly where one of TMDB's seasons ends (Black Clover's four make TMDB's one season of
 * 170). Null when they don't line up.
 *
 * `lengths`: each Showbox season's length, when worked out already; otherwise its last episode.
 */
async function onShowboxSeasons<T>(
	others: Map<string, T>,
	showbox: ListedEpisode[],
	show: TmdbShow,
	seriesStarts: () => Promise<number[]>,
	lengths: Map<number, number> | null
): Promise<Map<string, T> | null> {
	const seasons = lengths
		? [...lengths.keys()].sort((a, b) => a - b)
		: [...new Set(showbox.map((e) => e.season))].filter((n) => n > 0).sort((a, b) => a - b);
	// Counting from the first episode needs Showbox to start at season 1.
	if (seasons[0] !== 1) return null;
	// Where each Showbox season begins, counting from the first episode (0 = before the first).
	const before = new Map<number, number>();
	let total = 0;
	for (const n of seasons) {
		before.set(n, total);
		total += lengths?.get(n) ?? Math.max(...showbox.filter((e) => e.season === n).map((e) => e.episode));
	}

	const toCount = (key: string) => {
		const [season, episode] = key.split('-').map(Number);
		return season > 0 ? episodesBefore(show, season) + episode : 0;
	};
	const last = Math.max(0, ...[...others.keys()].map(toCount));
	const endsWithTmdb = tmdbSeasonEnds(show).includes(total);
	const startsIn = (starts: number[]) =>
		seasons.every((n) => {
			const begins = before.get(n)! + 1;
			return begins === 1 || begins > last || starts.includes(begins);
		});
	// Each where one of TMDB's begins will do (Attack on Titan's four, its last with two more on Showbox);
	// else where another source's series do (The Apothecary Diaries is TMDB's one season of 60).
	const linedUp = endsWithTmdb || startsIn([0, ...tmdbSeasonEnds(show)].map((end) => end + 1)) || startsIn(await seriesStarts());
	if (!linedUp) return null;

	const lastSeason = seasons[seasons.length - 1];
	const moved = new Map<string, T>();
	for (const [key, files] of others) {
		// Specials aren't counted in; they stay in Specials.
		if (key.startsWith('0-')) {
			moved.set(key, files);
			continue;
		}
		const at = toCount(key);
		if (!at) continue;
		// Past the end of Showbox's seasons, when those end where a TMDB season does: TMDB's
		// next seasons follow on as new ones (Black Clover's 2026 season is Showbox's season 5).
		if (at > total) {
			if (!endsWithTmdb) continue;
			const [season, episode] = key.split('-').map(Number);
			const firstAfter = show.seasons.filter((s) => s.number > 0 && episodesBefore(show, s.number) >= total);
			const index = firstAfter.sort((a, b) => a.number - b.number).findIndex((s) => s.number === season);
			if (index >= 0) moved.set(`${lastSeason + 1 + index}-${episode}`, files);
			continue;
		}
		const season = [...seasons].reverse().find((n) => before.get(n)! < at)!;
		moved.set(`${season}-${at - before.get(season)!}`, files);
	}
	return moved;
}

/**
 * A source's one long series, laid over TMDB's seasons: what it has as season 1 episode 62 is One Piece's
 * season 2 episode 1. Only when a whole season more fits in it: one or two extra are specials it counts in.
 */
export function overSeasons<T>(show: TmdbShow, listed: Map<string, T>): Map<string, T> {
	const count = new Map(show.seasons.filter((s) => s.number > 0).map((s) => [s.number, s.count]));
	const last = new Map<number, number>();
	const own = [...listed].map(([key, files]) => {
		const [season, episode] = key.split('-').map(Number);
		last.set(season, Math.max(last.get(season) ?? 0, episode));
		return { key, season, episode, files };
	});
	const long = new Set([...last].filter(([season, most]) => (count.get(season + 1) ?? 0) > 0 && most >= count.get(season)! + count.get(season + 1)!).map(([season]) => season));
	if (!long.size) return listed;
	const out = new Map<string, T>();
	const onward = own.filter(({ key, season, episode, files }) => {
		if (long.has(season) && episode > count.get(season)!) return true;
		out.set(key, files);
		return false;
	});
	for (let { season, episode, files } of onward) {
		for (let has = count.get(season); has && episode > has && count.has(season + 1); has = count.get(season)) {
			episode -= has;
			season++;
		}
		// (A season it also has on its own keeps that.)
		if (!out.has(`${season}-${episode}`)) out.set(`${season}-${episode}`, files);
	}
	return out;
}

/* ------------------------------------------------ putting it together */

// Keep source links in the player's actual order, including remapped seasons and extra rows.
const fanymeOrders = new Map<number, { at: number; keys: Map<string, string> }>();
export function fanymeKeyInPlayer(showId: number, season: number, episode: number) {
	const order = fanymeOrders.get(showId);
	if (order && Date.now() - order.at < 30 * 60_000) return order.keys.get(`${season}-${episode}`);
}

function rememberFanymeOrder(showId: number, episodes: ListedEpisode[]) {
	const keys = new Map<string, string>();
	for (const row of episodes) {
		const key = row.files.find(f => f.source === 'Fanyme')?.shareKey;
		if (key) keys.set(`${row.season}-${row.episode}`, key);
	}
	if (!keys.size) return;
	fanymeOrders.delete(showId);
	if (fanymeOrders.size >= 50) fanymeOrders.delete(fanymeOrders.keys().next().value!);
	fanymeOrders.set(showId, { at: Date.now(), keys });
}

/** Specials last; then by season and episode. */
const order = (a: ListedEpisode, b: ListedEpisode) =>
	(a.season === 0 ? 1000 : a.season) - (b.season === 0 ? 1000 : b.season) || a.episode - b.episode;

/** Start the lookups that use only the show's identity, not Showbox's episode coordinates. */
export function discoverEpisodes(title: string, year: string, showboxId: number, timing?: ResolveTiming, selectedId = 0) {
	return timed(timing, 'tmdb-show', () => tmdbShow(title, year, selectedId)).then(show => {
		if (!show) return null;
		let partial = false;
		const wait = showboxId ? 4000 : 10000;
		const pendingListings = new Set<string>();
		const listSource = async (source: string, name: string, work: () => Promise<Map<string, FileOption[]>>) => {
			const since = Date.now();
			try {
				const files = await timed(timing, name, work);
				if (noAnswerSince(source, since)) pendingListings.add(source);
				return files;
			} catch {
				pendingListings.add(source);
				return new Map<string, FileOption[]>();
			}
		};
		// Aniwave (aniwaves.ru) disabled while domain is down/parked — keep aniwaveFiles import for later if it returns.
		const aniwave: Promise<Map<string, AnimeCopies> | null> = Promise.resolve(new Map<string, AnimeCopies>());
		void aniwaveFiles;
		const free = Promise.all([
			listSource('Xumo Play', 'xumo-list', () => xumoFiles(show, wait)),
			listSource('Plex', 'plex-list', () => plexFiles(show, wait)),
			listSource('Pluto TV', 'pluto-list', () => plutoFiles(show, wait)),
			listSource('Tubi', 'tubi-list', () => tubiFiles(show, wait)),
			listSource('YouTube', 'official-list', () => channelFiles(show, showboxId ? 4000 : 15000)),
			listSource('Internet Archive', 'archive-list', () => archiveSeriesFiles(show, show.name || title, year, Math.max(wait, 12_000))),
			listSource('NFB', 'nfb-list', () => nfbFiles(show, wait)),
			listSource('ARTE', 'arte-list', () => arteFiles(show, wait))
		]);
		const seasons = show.seasons.filter(s => s.number > 0 && s.count > 0);
		const dated = timed(timing, 'tmdb-air-dates', () => Promise.all(seasons.map(async s => {
			const dates = await airDates(show.id, s.number).catch(() => new Map<number, string | null>());
			if (!dates.size) partial = true;
			return [s, dates] as const;
		})));
		let kickassPending = false;
		const kickass = show.anime
			? timed(timing, 'kickassanime-list', () => kaaFiles(show, title, showboxId ? 6000 : 15000, () => { kickassPending = true; }))
				.catch(() => { kickassPending = true; return new Map<string, AnimeCopies>(); })
			: Promise.resolve(new Map<string, AnimeCopies>());
		if (show.anime) void timed(timing, 'hianime-identity', () => warmMalEpisodeLookup(title)).catch(() => {});
		// Observe rejections even if the Febbox listing failed or is still in flight.
		const lists = Promise.all([aniwave, dated, free]);
		void lists.catch(() => {});
		void kickass.catch(() => {});
		return { show, lists, pendingListings, kickass, kickassPending: () => kickassPending, partial: () => partial };
	}).catch(error => {
		console.warn('[episodes] could not start discovery:', error);
		return null;
	});
}

/**
 * The main entry's episodes, plus any other entry's, plus greyed-out placeholders.
 * Anything that goes wrong leaves the main list as it was.
 */
export async function combineEpisodes(
	main: EpisodeList,
	mainTitle: string,
	mainShowboxId: number,
	year: string,
	timing?: ResolveTiming,
	discovery = discoverEpisodes(mainTitle, year, mainShowboxId, timing),
	onShowboxReady?: (episodes: ListedEpisode[]) => void
): Promise<EpisodeList> {
	try {
		const found = await discovery;
		if (!found) return { ...main, partial: true };
		const { show } = found;

		const episodes: ListedEpisode[] = main.episodes.map((e) => ({ ...e }));
		const have = new Set(episodes.map((e) => `${e.season}-${e.episode}`));
		const qualities = new Set(main.qualities);

		const companions = mainShowboxId ? await timed(timing, 'showbox-companions', () => findCompanions(mainTitle, mainShowboxId, show, main)) : [];
		const listings = companions.map((companion) =>
			timed(timing, 'febbox-companion-list', () => listEpisodes(`https://www.febcloud.com/share/${companion.shareKey}`))
				.then((value) => ({ value }), (error: unknown) => ({ error }))
		);
		let companionRefused = false;
		for (const [index, companion] of companions.entries()) {
			// Febbox not listing just now: this entry joins next time (the list isn't kept meanwhile).
			const result = await listings[index];
			if ('error' in result) {
				// One companion failing must not discard the other sources' episodes.
				companionRefused = true;
				continue;
			}
			const listed = result.value;
			const firstOwn = Math.min(...listed.seasons.filter((s) => s > 0), Infinity);
			for (const e of listed.episodes) {
				if (e.season === 0 || !Number.isFinite(firstOwn)) continue;
				const season = companion.firstSeason + (e.season - firstOwn);
				const key = `${season}-${e.episode}`;
				if (have.has(key)) continue; // the main entry's copy wins
				have.add(key);
				episodes.push({ ...e, season, shareKey: companion.shareKey });
				for (const f of e.files) if (f.quality) qualities.add(f.quality);
			}
		}

		// Episodes Showbox numbered from the series' start, moved to their own seasons.
		const mappedShowbox = timing?.begin('showbox-numbering');
		const slots = overlappingSeasonSlots(episodes, show.seasons);
		if (slots.size) {
			const bySlot = new Map(episodes.map((e) => [`${e.season}-${e.episode}`, e]));
			for (const [key, slot] of slots) {
				const from = bySlot.get(key)!;
				const to = bySlot.get(`${slot.season}-${slot.episode}`)!;
				const copies = from.files.map((f) => from.shareKey && !f.shareKey ? { ...f, shareKey: from.shareKey } : f);
				to.files = [...to.files, ...copies.filter((f) => !to.files.some((t) => t.fid === f.fid))];
				episodes.splice(episodes.indexOf(from), 1);
				have.delete(key);
			}
		}
		const lengths = wholeSeriesNumbers(episodes, show);
		if (lengths) {
			have.clear();
			for (const e of episodes) have.add(`${e.season}-${e.episode}`);
		}

		// Compare against Showbox before adding anything from another provider.
		const showboxEpisodes = [...episodes];
		const catalogOrder = (list: ListedEpisode[]) => list.flatMap((episode) => {
			const season = catalogSeason(show.id, episode.season);
			return season === null ? [] : [{ ...episode, season }];
		});
		const count = (n: number) => episodes.filter((e) => e.season === n).length;
		const sameNumbering = [...new Set(episodes.map((e) => e.season))].every((n) => {
			const tmdb = show.seasons.find((s) => s.number === n);
			return n === 0 || Boolean(tmdb && episodes.every((e) => e.season !== n || e.episode <= tmdb.count));
		});
		onShowboxReady?.(sameNumbering ? catalogOrder(showboxEpisodes) : showboxEpisodes);
		mappedShowbox?.();
		let startsWork: Promise<number[]> | undefined;
		// (Aniwave's too, aniwaveSeriesStarts, once aniwaves.ru is back.)
		const seriesStarts = () => {
			if (!show.anime) return Promise.resolve([] as number[]);
			// A timed-out caller gets [] for now, but the work keeps going and a later call can use it.
			startsWork ??= animeSeriesStarts(show, mainTitle).catch(() => []);
			return Promise.race([startsWork, new Promise<number[]>((late) => { const timer = setTimeout(() => late([]), 5000); timer.unref?.(); })]);
		};
		const inPlayerOrder = async <T>(mapped: Map<string, T>) =>
			sameNumbering || !mapped.size ? mapped : await onShowboxSeasons(mapped, showboxEpisodes, show, seriesStarts, lengths) ?? new Map<string, T>();

		// Aniwave's copies: alongside Showbox's files where both have an episode (Showbox's
		// stay first), and on their own where only Aniwave has it. Waited on for six seconds at
		// most when Showbox has the show (a slower answer is kept for next time); longer when
		// another source is all there is.
		let partial = companionRefused;
		const pendingSources: string[] = [];
		const pending = (source: string) => () => {
			partial = true;
			if (!pendingSources.includes(source)) pendingSources.push(source);
		};
		const placeAniwaveCopies = async (others: Map<string, AnimeCopies> | null): Promise<Map<string, AnimeCopies> | null> => {
			if (!show.anime) return null;
			if (!others) pending('Aniwave')();
			// Showbox numbering seasons its own way (Re:Zero: TMDB has one season of 85, Showbox
			// four): Aniwave's episodes are moved onto Showbox's seasons, or left out if they
			// can't be lined up for certain.
			else if (!sameNumbering) {
				// When the seasons can't be lined up, the specials still can: they're numbered on their own.
				const specials = new Map([...others].filter(([key]) => key.startsWith('0-')));
				const placed = await timed(timing, 'aniwave-mapping', () => inPlayerOrder(others));
				return placed.size ? placed : specials;
			}
			return others;
		};
		const [aniwave, dated, free] = await found.lists;
		partial ||= found.partial();
		for (const source of found.pendingListings) pending(source)();
		const others = await placeAniwaveCopies(aniwave);
		const [xumo, plex, pluto, tubi, channel, archive, nfb, arte] = await timed(timing, 'free-source-mapping', () => Promise.all(free.map(inPlayerOrder)));
		if (others) {
			// OVAs and specials go after any specials Showbox already has, never onto one of them.
			const showboxSpecials = Math.max(0, ...episodes.filter((e) => e.season === 0).map((e) => e.episode));
			for (const [key, { files, name, specialKey }] of others) {
				const [season, number] = key.split('-').map(Number);
				const episode = season === 0 ? showboxSpecials + number : number;
				const listed = episodes.find((e) => e.season === season && e.episode === episode);
				if (listed) listed.files = [...listed.files, ...files];
				else episodes.push({ season, episode, files, specialKey, ...(name ? { name } : {}) });
				have.add(`${season}-${episode}`);
				for (const f of files) qualities.add(f.quality);
			}
		}

		// Keep the TMDB coordinates in share keys; only the player's episode slots are renumbered.
		{
			const probes = new Map<string, { files: FileOption[]; vidfastCandidate: string; airDate: string }>();
			for (const [season, dates] of dated) {
				for (let episode = 1; episode <= season.count; episode++) {
					const aired = dates.get(episode);
					if (!aired || !hasAired(aired)) continue;
					const what = { type: 'tv' as const, id: show.id, season: season.number, episode };
					probes.set(`${season.number}-${episode}`, { files: unasked(what), vidfastCandidate: vidfastShareKey(what), airDate: aired });
				}
			}
			for (const [key, { files, vidfastCandidate, airDate }] of await timed(timing, 'tmdb-episode-mapping', () => inPlayerOrder(probes))) {
				const [season, episode] = key.split('-').map(Number);
				const listed = episodes.find((e) => e.season === season && e.episode === episode);
				if (listed) { listed.files = [...listed.files, ...files]; listed.vidfastCandidate = vidfastCandidate; listed.airDate ??= airDate; }
				else episodes.push({ season, episode, files, vidfastCandidate, airDate });
				have.add(key);
			}

			// Free ad-supported VOD sources matched by TMDB numbering.
			for (const [key, files] of xumo) {
				const [season, episode] = key.split('-').map(Number);
				const listed = episodes.find((e) => e.season === season && e.episode === episode);
				if (listed) listed.files = withXumo(listed.files, files);
				else episodes.push({ season, episode, files });
				have.add(key);
				for (const f of files) qualities.add(f.quality);
			}
			for (const [key, files] of plex) {
				const [season, episode] = key.split('-').map(Number);
				const listed = episodes.find((e) => e.season === season && e.episode === episode);
				if (listed) listed.files = withPlex(listed.files, files);
				else episodes.push({ season, episode, files });
				have.add(key);
				for (const f of files) qualities.add(f.quality);
			}
			for (const [key, files] of pluto) {
				const [season, episode] = key.split('-').map(Number);
				const listed = episodes.find((e) => e.season === season && e.episode === episode);
				if (listed) listed.files = withPluto(listed.files, files);
				else episodes.push({ season, episode, files });
				have.add(key);
				for (const f of files) qualities.add(f.quality);
			}
			for (const [key, files] of tubi) {
				const [season, episode] = key.split('-').map(Number);
				const listed = episodes.find((e) => e.season === season && e.episode === episode);
				if (listed) listed.files = withTubi(listed.files, files);
				else episodes.push({ season, episode, files });
				have.add(key);
				for (const f of files) qualities.add(f.quality);
			}

			// Internet Archive's copies: ahead of unverified embed probes. (Of a newer show they're small uploads, and the
			// player's list puts them last: uploadsLast(). Chernobyl started on 345 MB an hour, in 480p, 2026-12-27.)
			for (const [key, files] of archive) {
				const [season, episode] = key.split('-').map(Number);
				const listed = episodes.find((e) => e.season === season && e.episode === episode);
				if (listed) {
					const idx = listed.files.findIndex((f) => f.source === '7Movies' || f.source === 'Movy' || f.source === 'Vidfast' || f.source === 'Rive' || f.source === 'Vixsrc');
					listed.files = idx === -1 ? [...listed.files, ...files] : [...listed.files.slice(0, idx), ...files, ...listed.files.slice(idx)];
				} else {
					episodes.push({ season, episode, files });
				}
				have.add(key);
				for (const f of files) qualities.add(f.quality);
			}

			// The publisher's exact episode is a fallback, not the first choice. So are NFB's and ARTE's.
			for (const [key, files] of [...channel, ...nfb, ...arte]) {
				const [season, episode] = key.split('-').map(Number);
				const listed = episodes.find((e) => e.season === season && e.episode === episode);
				if (listed) listed.files = [...listed.files, ...files];
				else episodes.push({ season, episode, files });
				have.add(key);
				for (const f of files) qualities.add(f.quality);
			}
		}

		// HiAnime, for anime (sources/hianime.ts): asked by MyAnimeList numbering, which counts from the
		// series' first episode, so it lines up with whichever way this list numbers its seasons
		// (Showbox's or TMDB's). At most a few seconds the first time (kept after).
		if (show.anime) {
			// A listing is evidence even when TMDB hasn't supplied an air date. Keep
			// the season bounds and known future dates when adding provider-only rows.
			const slotsByNumber = new Map<string, boolean>();
			for (const [s, dates] of dated) {
				for (let episode = 1; episode <= s.count; episode++) {
					const date = dates.get(episode) ?? s.airDate;
					if (!date || hasAired(date)) slotsByNumber.set(`${s.number}-${episode}`, true);
				}
			}
			const eligible = new Map<string, { season: number; episode: number }>();
			for (const key of (await inPlayerOrder(slotsByNumber)).keys()) {
				const [season, episode] = key.split('-').map(Number);
				eligible.set(key, { season, episode });
			}
			const regularRows = new Map<string, ListedEpisode>(episodes.filter(e => e.season > 0).map(e => [`${e.season}-${e.episode}`, e]));
			const coordinates = new Map(eligible);
			for (const [key, e] of regularRows) if (e.files.length) coordinates.set(key, e);
			const last = new Map<number, number>();
			for (const e of coordinates.values()) last.set(e.season, Math.max(last.get(e.season) ?? 0, e.episode));
			const before = (season: number) => [...last].filter(([s]) => s < season).reduce((n, [, count]) => n + count, 0);
			const listed = [...coordinates.values()]
				.filter((e) => !sameNumbering || catalogSeason(show.id, e.season) !== null)
				.map((e) => ({
					season: e.season,
					episode: e.episode,
					overall: sameNumbering && catalogSeason(show.id, e.season) !== e.season
						? malChainEpisodeOf(show.id, e.season, episodesBefore(show, e.season) + e.episode)
						: (sameNumbering ? episodesBefore(show, e.season) : before(e.season)) + e.episode
				}));
			const wait = mainShowboxId ? 6000 : 15000;
			const failed = (source: string) => (error: unknown) => {
				console.warn(`[episodes] ${source} lookup failed`, error);
				pending(source)();
				return new Map<string, never>();
			};
			const [hianime, kickass, anipmRaw, animesugeRaw, fanyme, anidream, animeggSeries] = await Promise.all([
				timed(timing, 'hianime-list', () => hianimeFiles(show, mainTitle, listed, wait, pending('HiAnime'))).catch(failed('HiAnime')),
				found.kickass,
				timed(timing, 'anipm-list', () => anipmFiles(show, mainTitle, wait, pending('AniPM'))).catch(failed('AniPM')),
				timed(timing, 'animesuge-list', () => animesugeFiles(show, mainTitle, wait, pending('AnimeSuge'))).catch(failed('AnimeSuge')),
				timed(timing, 'fanyme-list', () => fanymeFiles(show, mainTitle, wait, pending('Fanyme'))).catch(failed('Fanyme')),
				timed(timing, 'anidream-list', () => anidreamFiles(show, mainTitle, wait, pending('AniDream'))).catch(failed('AniDream')),
				timed(timing, 'animegg-list', () => animeggSeriesFiles(show, mainTitle, wait, pending('Animegg'))).catch(failed('Animegg'))
			]);
			if (found.kickassPending()) pending('KickAssAnime')();
			// The specials first (sources/specials.ts): each site may leave one out, or be the only one
			// with it, and has its own name for it.
			const listings = [kickass, anipmRaw, animesugeRaw, fanyme, anidream, animeggSeries.size ? animeggSeries : animeggFiles(show.id)];
			const listedSpecials = episodes.filter(e => e.season === 0);
			const arranged = await timed(timing, 'anime-specials', () => arrangeSpecials(
				show, listings,
				new Map(listedSpecials.map(e => [e.episode, e.files.map(f => f.name).join(' ')])),
				dated.map(([s, dates]) => ({ season: s.number, dates }))
			));
			/** Specials that are one of the show's episodes after all: more copies of that one. */
			const alsoEpisodes = new Map<string, FileOption[]>();
			for (const { season, episode, files, ...about } of arranged) {
				for (const file of files) qualities.add(file.quality);
				if (season > 0) {
					alsoEpisodes.set(`${season}-${episode}`, files);
					continue;
				}
				const listed = listedSpecials.find(e => e.episode === episode);
				if (listed) Object.assign(listed, about, { files: [...listed.files, ...files] });
				else episodes.push({ season, episode, files, ...about });
				have.add(`0-${episode}`);
			}
			// Showbox counts some of TMDB's specials as a season's last episodes: named after them there, with their copies.
			for (const [s, dates] of dated) {
				const past = showboxEpisodes.filter(e => e.season === s.number && e.episode > s.count);
				const last = dates.get(s.count);
				if (!past.length || !last) continue;
				const next = dated.find(([other]) => other.number === s.number + 1)?.[0].airDate ?? null;
				const specials = await tmdbSeasonEpisodes(show.id, 0).catch(() => []);
				for (const [number, special] of specialsAtTheEnd(past.map(e => e.episode), last, next, specials)) {
					const row = past.find(e => e.episode === number)!;
					const twin = episodes.find(e => e.season === 0 && e.episode === special.episode && !listedSpecials.includes(e));
					Object.assign(row, { name: special.name, airDate: special.airDate, still: special.still, runtime: special.runtime });
					if (!twin) continue;
					row.files = [...row.files, ...twin.files];
					episodes.splice(episodes.indexOf(twin), 1);
					have.delete(`0-${special.episode}`);
				}
			}
			const regular = [...listings.map(list => new Map([...list].filter(([key]) => !key.startsWith('0-')).map(([key, { files }]) => [key, files]))), alsoEpisodes];
			const mapped = await timed(timing, 'anime-episode-mapping', () =>
				Promise.all(regular.map(list => inPlayerOrder(overSeasons(show, list))))
			);
			for (const source of [hianime, ...mapped]) {
				for (const [key, files] of source) {
					if (!files.length) continue;
					let row = regularRows.get(key);
					if (!row) {
						const slot = eligible.get(key);
						if (!slot) continue;
						row = { ...slot, files: [] };
						regularRows.set(key, row);
						episodes.push(row);
						have.add(key);
					}
					row.files = [...row.files, ...files];
					for (const f of files) qualities.add(f.quality);
				}
			}
		}

		const seasonsHere = [...new Set(episodes.map((e) => e.season))];
		if (sameNumbering) {
			// (With Nyaa on, an anime only Nyaa has is still listed from TMDB's seasons: every episode gets its Nyaa copy below.)
			const withNyaa = show.anime && nyaaOn();
			const seasonsToFill = withNyaa ? new Set([...seasonsHere, ...show.seasons.filter((s) => s.number > 0).map((s) => s.number)]) : seasonsHere;
			for (const n of seasonsToFill) {
				if (n === 0) continue;
				// (A season only another source has, TMDB not listing it: nothing to fill in.)
				const tmdb = show.seasons.find((s) => s.number === n);
				if (!tmdb || count(n) >= tmdb.count) continue;
				const dates = dated.find(([s]) => s.number === n)?.[1];
				for (let ep = 1; ep <= tmdb.count; ep++) {
					if (have.has(`${n}-${ep}`)) continue;
					episodes.push({ season: n, episode: ep, files: [], available: false, airDate: dates?.get(ep) ?? null });
				}
			}
		}

		// Nyaa last (sources/nyaa.ts, when turned on): every anime episode gets its copy, including
		// episodes — or whole shows — no streaming site has. A torrent is the slowest to start, so
		// the player asks it only when picked or when everything else has failed (WatchPlayer's linkFor).
		if (show.anime && nyaaOn()) {
			const indexed = new Map<string, { season: number; episode: number }>();
			for (const s of show.seasons.filter((s) => s.number > 0)) {
				for (let episode = 1; episode <= s.count; episode++) indexed.set(`${s.number}-${episode}`, { season: s.number, episode });
			}
			const coords = await inPlayerOrder(indexed);
			const airDates = new Map(dated.map(([s, dates]) => [s.number, dates]));
			for (const e of episodes) {
				const slot = coords.get(`${e.season}-${e.episode}`);
				if (!slot) continue;
				// (An unaired TMDB placeholder stays unplayable, without a copy, until its air date.)
				if (e.available === false) {
					const air = airDates.get(e.season)?.get(e.episode) ?? e.airDate ?? null;
					if (air && !hasAired(air)) continue;
				}
				e.files = [...e.files, ...nyaaCopy({ type: 'tv', id: show.id, ...slot })];
			}
		}
		for (const row of episodes) {
			if (row.available === false && row.files.length) delete row.available;
		}

		const catalogEpisodes = (sameNumbering ? catalogOrder(episodes) : episodes).sort(order);
		if (show.anime) rememberFanymeOrder(show.id, catalogEpisodes);
		const seasons = [...new Set(catalogEpisodes.map((e) => e.season))];
		return {
			seasons,
			episodes: catalogEpisodes,
			qualities: [...qualities].sort((a, b) => parseInt(b) - parseInt(a)),
			...(pendingSources.length ? { pendingSources } : {}),
			...(partial ? { partial } : {})
		};
	} catch (error) {
		console.warn('[episodes] could not combine:', error);
		return { ...main, partial: true };
	}
}
