/**
 * Catasong → Guess the Anime: hear 15 s of an anime opening or ending (its start, or any part), name the anime.
 *
 * Where the songs come from: AnimeThemes (animethemes.moe) keeps every opening and ending as a
 * sound file (Ogg Opus on a.animethemes.moe), and its public GraphQL API (90 asks a minute, no
 * key) finds them by AniList id, 50 anime per ask. Which anime: AniList's most popular, 50 to a
 * page, so a level is a range of pages (Easy is the 150 best known, Niche is 1,201st–2,500th).
 * "My anime" is every anime in the library.
 *
 * A level's list is made the first time it's played, a page at a time, and kept 14 days
 * (watch_order_cache, `catasong-anime2|<level>`). Rounds can start once the first page is in;
 * the rest keeps coming in the background.
 *
 * The answer stays here: the page gets a round's token, its sound through
 * /api/catasong/anime/audio/<token> (so the file name doesn't give it away), and the answer
 * only once it's guessed or given up.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dbPath } from '../db';
import { anilistResting, anilistSaidWait } from '../metadata/anilistNodes';
import { sameShowByName, showRoots } from '../metadata/franchise';
import { normalizeTitle, withoutQualifier } from '../metadata/types';
import { getOrderCache, saveOrderCache, libraryAnime } from '../db/queries';
import { bestOf, bestsUnder, mine, noteBest, setMine, type Mode } from '../gameScores';
import { currentProfile } from '../profile';
import { cycleChoices, type Cycle } from './cycle';
import { cycleKey, readCycle, savePick } from './history';
import { seed, today, yesterday } from './daily';

export type Level = 'easy' | 'medium' | 'hard' | 'niche' | 'mine';
export type Kinds = 'op' | 'ed' | 'both';

export const LEVELS: { value: Level; label: string }[] = [
	{ value: 'easy', label: 'Easy' },
	{ value: 'medium', label: 'Medium' },
	{ value: 'hard', label: 'Hard' },
	{ value: 'niche', label: 'Niche' },
	{ value: 'mine', label: 'My anime' }
];

/** AniList popularity pages (50 anime each) per level. */
const PAGES: Record<Exclude<Level, 'mine'>, { from: number; to: number }> = {
	// Easy was the 150 best known, ~125 different shows once seasons go together: a friend playing
	// long streaks heard the same songs again and again (owner, 2026-12-06). Now the 200 best known.
	easy: { from: 1, to: 4 },
	medium: { from: 5, to: 10 },
	hard: { from: 11, to: 24 },
	niche: { from: 1, to: 30 }
};
const NICHE_MAX = 10_000;

/*
 * A long streak reaches further: every 40 in a row adds the next AniList page (50 anime) to the
 * level, up to 20 more, so a streak of 200 on Easy plays from the 450 best known instead of going
 * round the first 200 again (owner, 2026-12-06: "it should slowly expand the longer a user's
 * streak gets"). Back to the level's own pages when the streak starts again.
 */
const STREAK_PER_PAGE = 40;
const MOST_EXTRA_PAGES = 20;
function lastPage(level: Level, streak = 0): number {
	if (level === 'mine') return 0;
	const extra = level === 'niche' ? 0 : Math.min(MOST_EXTRA_PAGES, Math.floor(Math.max(0, streak) / STREAK_PER_PAGE));
	return PAGES[level].to + extra;
}

/** `page`: the AniList page it came from (lists made before 2026-12-06 don't say: the level's own pages). */
export type Show = { id: number; english: string | null; romaji: string; cover: string | null; year: number | null; page?: number };
type Theme = { audio: string; show: number; type: 'OP' | 'ED'; sequence: number | null; song: string | null; artist: string | null };
type Pool = { shows: Show[]; themes: Theme[]; page: number; done: boolean; ids?: string };

const KEEP = 14 * 24 * 60 * 60 * 1000;
const MINE_KEEP = 24 * 60 * 60 * 1000;
const ANILIST = 'https://graphql.anilist.co';
const THEMES = 'https://rs.animethemes.moe/graphql';
const AUDIO = 'https://a.animethemes.moe/';
/** AnimeThemes asks for a User-Agent. A plain name, nothing that says whose Catalog it is (as music.ts). */
export const UA = 'Catalog/4 (personal media library)';

const cacheKey = (level: Level) => `${level === 'niche' ? 'catasong-anime3' : 'catasong-anime2'}|${level}`;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/* ------------------------------------------------------------------ asking AniList and AnimeThemes */

const SHOWS_QUERY = `
query ($page: Int, $ids: [Int], $popularity: Int, $niche: Boolean!) {
  Page(page: $page, perPage: 50) {
    media(type: ANIME, sort: POPULARITY_DESC, popularity_lesser: $popularity, isAdult: false, id_in: $ids, format_in: [TV, TV_SHORT, MOVIE, ONA, OVA, SPECIAL]) {
      id
      title { romaji english }
      coverImage { large }
      seasonYear
      relations @include(if: $niche) { edges { relationType node { popularity } } }
    }
  }
}`;

type AniListShow = { id: number; title: { romaji: string | null; english: string | null }; coverImage: { large: string | null }; seasonYear: number | null; relations?: { edges: { relationType: string; node: { popularity: number | null } }[] } };
type BrowseShow = Show & { popularRelative?: boolean };

/** One page of shows, or null when AniList can't be asked right now. */
async function showsPage(page: number, ids?: number[], popularity?: number): Promise<BrowseShow[] | null> {
	if (anilistResting()) return null;
	try {
		const response = await fetch(ANILIST, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify({ query: SHOWS_QUERY, variables: { page, ids, popularity, niche: popularity !== undefined } }),
			signal: AbortSignal.timeout(10_000)
		});
		if (response.status === 429) {
			anilistSaidWait(response);
			return null;
		}
		if (!response.ok) return null;
		const payload = (await response.json()) as { data?: { Page?: { media?: AniListShow[] } } };
		return (payload.data?.Page?.media ?? []).map((m) => ({
			id: m.id,
			english: m.title.english,
			romaji: m.title.romaji ?? m.title.english ?? '',
			cover: m.coverImage.large,
			year: m.seasonYear,
			popularRelative: m.relations?.edges.some(e => ['PREQUEL', 'SEQUEL', 'PARENT', 'SIDE_STORY', 'SPIN_OFF', 'ALTERNATIVE'].includes(e.relationType) && (e.node.popularity ?? 0) >= NICHE_MAX)
		}));
	} catch {
		return null;
	}
}

const THEMES_QUERY = (ids: number[]) => `
query {
  filterAnimeByExternalSite(site: ANILIST, id: [${ids.join(',')}]) {
    resources { edges { node { site link } } }
    themes {
      type
      sequence
      song { title { romaji } staff { role artist { name { main } } } }
      entries { videos { nodes { overlap nc audio { basename } } } }
    }
  }
}`;

type ThemesAnswer = {
	resources: { edges: { node: { site: string; link: string | null } }[] };
	themes: {
		type: string;
		sequence: number | null;
		song: { title: { romaji: string | null } | null; staff: { role: string | null; artist: { name: { main: string } } | null }[] } | null;
		entries: { videos: { nodes: { overlap: string | null; nc: boolean | null; audio: { basename: string } | null }[] } }[];
	}[];
};

/** Every opening and ending AnimeThemes has for these AniList ids (50 at most), or null if it didn't answer. */
async function themesFor(ids: number[]): Promise<Theme[] | null> {
	if (ids.length === 0) return [];
	try {
		const response = await fetch(THEMES, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA },
			body: JSON.stringify({ query: THEMES_QUERY(ids) }),
			signal: AbortSignal.timeout(20_000)
		});
		if (!response.ok) return null;
		const payload = (await response.json()) as { data?: { filterAnimeByExternalSite?: ThemesAnswer[] } };
		const list = payload.data?.filterAnimeByExternalSite;
		if (!list) return null;

		const wanted = new Set(ids);
		const seen = new Set<string>();
		const themes: Theme[] = [];
		for (const anime of list) {
			const show = anime.resources.edges
				.map(({ node }) => (node.site === 'ANILIST' ? Number(node.link?.match(/anime\/(\d+)/)?.[1]) : NaN))
				.find((id) => wanted.has(id));
			if (!show) continue;
			for (const theme of anime.themes) {
				if (theme.type !== 'OP' && theme.type !== 'ED') continue;
				// Only the song by itself: a video whose song plays over the episode (overlap OVER or
				// TRANSITION: Cowboy Bebop's last ending, Domestic Girlfriend's second) is mostly the
				// episode's own sound, talking and footsteps. Creditless copies first. No name, no round.
				if (!theme.song?.title?.romaji) continue;
				const clean = theme.entries
					.flatMap((e) => e.videos.nodes)
					.filter((v) => v.audio?.basename && (v.overlap ?? 'NONE') === 'NONE')
					.sort((a, b) => Number(Boolean(b.nc)) - Number(Boolean(a.nc)));
				const audio = clean[0]?.audio?.basename;
				if (!audio || seen.has(audio)) continue;
				seen.add(audio);
				const singer = theme.song?.staff.find((s) => s.role === 'Performance') ?? theme.song?.staff[0];
				themes.push({
					audio,
					show,
					type: theme.type,
					sequence: theme.sequence,
					song: theme.song?.title?.romaji ?? null,
					artist: singer?.artist?.name.main ?? null
				});
			}
		}
		return themes;
	} catch {
		return null;
	}
}

/* ------------------------------------------------------------------ the library's anime on AniList */

const MATCH_KEY = 'catasong-anime-match2';
/** TMDB key ("tmdb:tv:1429") → its AniList show, or 0 when AniList had nothing by that name. Kept for good. */
let matched: Record<string, Show | 0> | undefined;

/**
 * Matches library anime from TMDB to AniList by name (and year, within one), all in one AniList
 * ask (aliases). The show's name, poster and year come in the same answer, so nothing more is
 * asked of AniList for them. False when AniList can't be asked right now.
 */
async function matchOnAniList(batch: { key: string; title: string; year: number | null }[]): Promise<boolean> {
	if (batch.length === 0) return true;
	if (anilistResting()) return false;
	const query = `query (${batch.map((_, n) => `$s${n}: String`).join(', ')}) { ${batch
		.map(
			(_, n) =>
				`m${n}: Page(perPage: 3) { media(search: $s${n}, type: ANIME, isAdult: false) { id title { romaji english } coverImage { large } seasonYear } }`
		)
		.join(' ')} }`;
	const variables = Object.fromEntries(batch.map((a, n) => [`s${n}`, a.title]));
	try {
		const response = await fetch(ANILIST, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify({ query, variables }),
			signal: AbortSignal.timeout(10_000)
		});
		if (response.status === 429) {
			anilistSaidWait(response);
			return false;
		}
		if (!response.ok) return false;
		const payload = (await response.json()) as { data?: Record<string, { media: AniListShow[] }> };
		batch.forEach((a, n) => {
			const found = payload.data?.[`m${n}`]?.media ?? [];
			const near = found.find((m) => a.year && m.seasonYear && Math.abs(m.seasonYear - a.year) <= 1) ?? found[0];
			matched![a.key] = near
				? { id: near.id, english: near.title.english, romaji: near.title.romaji ?? near.title.english ?? a.title, cover: near.coverImage.large, year: near.seasonYear }
				: 0;
		});
		saveOrderCache(MATCH_KEY, matched, Date.now());
		return true;
	} catch {
		return false;
	}
}

/**
 * "My anime", ten library anime at a time: match them (AniList, only those not matched before),
 * then ask AnimeThemes for their songs, and keep what's found at once, so the first round can
 * start after the first ten instead of after the whole library (owner, 2026-11-26: it "took
 * forever"). `page` counts the library anime gone through.
 */
async function buildMine(fresh: boolean) {
	matched ??= (getOrderCache(MATCH_KEY)?.value as Record<string, Show | 0> | undefined) ?? {};
	const old = saved('mine');
	const anime = libraryAnime();
	const idsKey = String(anime.length);
	let pool: Pool = !fresh && old && old.pool.ids === idsKey ? old.pool : { shows: [], themes: [], page: 0, done: false, ids: idsKey };
	const at = pool === old?.pool ? old.at : Date.now();
	const known = new Set(pool.shows.map((s) => s.id));

	for (let from = pool.page; from < anime.length; from += 10) {
		const chunk = anime.slice(from, from + 10);
		const asked = chunk.filter((a) => a.key.startsWith('tmdb:') && !(a.key in matched!));
		if (!(await matchOnAniList(asked))) return;
		const fromAniList = chunk.filter((a) => a.key.startsWith('anilist:')).map((a) => Number(a.key.slice(8)));
		const listed = fromAniList.length ? await showsPage(1, fromAniList) : [];
		if (listed === null) return;
		const shows = [...chunk.map((a) => matched![a.key]).filter((s): s is Show => Boolean(s)), ...listed].filter(
			(s, i, all) => !known.has(s.id) && all.findIndex((o) => o.id === s.id) === i
		);
		const themes = await themesFor(shows.map((s) => s.id));
		if (!themes) return;
		const withSongs = new Set(themes.map((t) => t.show));
		for (const show of shows) known.add(show.id);
		pool = {
			...pool,
			shows: [...pool.shows, ...shows.filter((s) => withSongs.has(s.id))],
			themes: [...pool.themes, ...themes],
			page: Math.min(anime.length, from + 10)
		};
		keep('mine', pool, at);
		if (asked.length || listed.length) await sleep(1500);
	}
	keep('mine', { ...pool, done: true }, at);
}

/* ------------------------------------------------------------------ each level's list */

const pools = new Map<Level, { pool: Pool; at: number }>();
const building = new Set<Level>();

function saved(level: Level): { pool: Pool; at: number } | undefined {
	const kept = pools.get(level);
	if (kept) return kept;
	const row = getOrderCache(cacheKey(level));
	if (!row) return undefined;
	const found = { pool: row.value as Pool, at: row.at };
	pools.set(level, found);
	listsChanged++;
	return found;
}

function keep(level: Level, pool: Pool, at: number) {
	listsChanged++;
	pools.set(level, { pool, at });
	saveOrderCache(cacheKey(level), pool, at);
}

/**
 * Adds AniList pages to a level's list until it's whole; stops (to carry on later) when either site
 * doesn't answer. `pages` stops it sooner: just enough of the list for rounds to start.
 */
async function build(level: Level, fresh: boolean, pages = Infinity, to = level === 'mine' ? 0 : PAGES[level].to) {
	if (building.has(level)) return;
	building.add(level);
	try {
		if (level === 'mine') return await buildMine(fresh);
		const old = saved(level);
		let pool: Pool = !fresh && old ? old.pool : { shows: [], themes: [], page: 0, done: false };
		const at = pool === old?.pool ? old.at : Date.now();
		const range = PAGES[level];
		const first = Math.max(pool.page + 1, range.from);

		for (let page = first; page <= to && page < first + pages; page++) {
			const listed = await showsPage(page, undefined, level === 'niche' ? NICHE_MAX : undefined);
			if (!listed) return;
			if (!listed.length) break;
			const shows = listed.filter(s => !s.popularRelative);
			const themes = await themesFor(shows.map((s) => s.id));
			if (!themes) return;
			const withSongs = new Set(themes.map((t) => t.show));
			pool = {
				...pool,
				shows: [...pool.shows, ...shows.filter((s) => withSongs.has(s.id)).map((s) => ({ ...s, page }))],
				themes: [...pool.themes, ...themes],
				page
			};
			// A fresh list only replaces the old one once it has as much as the old one had.
			if (!old || pool.page >= old.pool.page || !fresh) keep(level, pool, at);
			await sleep(2200);
		}
		// Stopped early on purpose: the rest comes when the level is played.
		if (pool.page >= first - 1 + pages && pool.page < to) return;
		keep(level, { ...pool, done: true }, at);
	} finally {
		building.delete(level);
	}
}

/** How far a level's list has got, for the page's "getting ready" line. */
export function progressOf(level: Level): { done: number; of: number } | null {
	if (level !== 'mine') return null;
	return { done: saved('mine')?.pool.page ?? 0, of: libraryAnime().length };
}

const KINDS: Kinds[] = ['both', 'op', 'ed'];
const DIFFICULTIES: Exclude<Level, 'mine'>[] = ['easy', 'medium', 'hard', 'niche'];

/**
 * Starts (or carries on) making the level's list, with a round and its song ready for each kind of
 * song, so Start, and changing between Both, Openings and Endings, play at once. The levels beside
 * it get a round ready for the kind being played too (owner, 2026-12-03: a friend changed from
 * Both to Openings and "it had to load all over again").
 */
export function warm(level: Level, kinds: Kinds = 'both') {
	poolFor(level);
	for (const kind of KINDS) prepare(level, kind);
	const at = DIFFICULTIES.indexOf(level as Exclude<Level, 'mine'>);
	for (const near of [DIFFICULTIES[at - 1], DIFFICULTIES[at + 1]]) {
		if (near && saved(near)?.pool.themes.length) prepare(near, kinds, 1, false);
	}
	void startEveryLevel();
}

/**
 * A round ready for every level whose list is already made, so changing level plays at once too.
 */
export function warmMade() {
	for (const { value } of LEVELS) if (saved(value)?.pool.themes.length) prepare(value, 'both', 1, false);
}

let startingLevels: Promise<void> | null = null;

/**
 * The first AniList page of every difficulty not made yet, one after another, so moving the
 * slider never waits for a list from nothing. A page is 50 anime, plenty for rounds; the rest of a
 * list comes when that level is played. Four asks at most, spaced out for AniList's limit.
 */
function startEveryLevel(): Promise<void> {
	startingLevels ??= (async () => {
		for (const level of DIFFICULTIES) {
			if (saved(level)?.pool.themes.length) continue;
			// (Easy is usually making its list already: that one is waited for, not asked twice.)
			while (building.has(level)) await sleep(500);
			if (!saved(level)?.pool.themes.length) {
				await build(level, false, 1);
				await sleep(2200);
			}
			if (saved(level)?.pool.themes.length) prepare(level, 'both', 1, false);
		}
	})().finally(() => (startingLevels = null));
	return startingLevels;
}

/** Posters for the page's background: the level's shows, else Easy's. */
export function postersFor(level: Level): string[] {
	const shows = saved(level)?.pool.shows.length ? saved(level)!.pool.shows : (saved('easy')?.pool.shows ?? []);
	const covers = shows.map((s) => s.cover).filter((c): c is string => Boolean(c));
	for (let i = covers.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[covers[i], covers[j]] = [covers[j], covers[i]];
	}
	return covers.slice(0, 40);
}

/**
 * A level's list as it is now (maybe still coming in), starting or carrying on its making.
 * `grow` false: as it is, for a round made ahead for a level that isn't being played.
 */
function poolFor(level: Level, grow = true, streak = 0): Pool | undefined {
	const kept = saved(level);
	if (!grow && kept) return kept.pool;
	const stale = kept && Date.now() - kept.at > (level === 'mine' ? MINE_KEEP : KEEP);
	// The library's anime list changing shows as a different count (a cheap check; the day-old rule catches swaps).
	const mineChanged = level === 'mine' && kept && kept.pool.ids !== String(libraryAnime().length);
	const reach = lastPage(level, streak);
	const short = kept && level !== 'mine' && kept.pool.page < reach && kept.pool.page >= PAGES[level].from;
	if (!kept || !kept.pool.done || short) void build(level, false, Infinity, Math.max(reach, kept?.pool.page ?? 0));
	else if (stale || mineChanged) void build(level, true);
	return kept?.pool;
}

/* ------------------------------------------------------------------ rounds */

type Round = { theme: Theme; show: Show; level: Level; at: number; daily?: { date: string; profile: number; choices: Choice[] } };
const rounds = new Map<string, Round>();
const ROUND_LIFE = 6 * 60 * 60 * 1000;

export type RoundAnswer =
	| { token: string; type: 'OP' | 'ED' }
	| { waiting: true; have: number; progress: { done: number; of: number } | null }
	| { empty: true };

export type Choice = { id: number; name: string; other: string | null; cover: string | null };

/*
 * Rounds made ahead: AnimeThemes takes about a second to start sending a song and two or three to
 * send it all (owner, 2026-11-26: "takes a while still"). So a round is made, and its song
 * downloaded here, before it's asked for: one per level and song kind, made when the page opens
 * (`warm`) and again each time one is handed out. The page then gets its song from memory.
 */
/*
 * While a level is played, two rounds are kept ready, and one whose song has already come is
 * handed out first. With one, a slow song from AnimeThemes held the next round up, and skipping
 * on just reached the same wait (owner, 2026-11-26). A song not here in 15 s isn't waited for:
 * the page tries another round.
 */
// Four since 2026-12-06: with two, a slow evening on AnimeThemes left none downloaded, and the page
// went through three songs and said it didn't load (owner: "the 4 cards refreshed 3 times").
const READY_PLAYING = 4;
const ready = new Map<string, string[]>();
const sounds = new Map<string, Promise<{ bytes: ArrayBuffer; type: string } | null>>();
/** Rounds whose song has come, and ones whose song didn't. */
const arrived = new Set<string>();
const missing = new Set<string>();
const failedAudio = new Map<string, number>();

/**
 * The last few songs downloaded, by file: the day's song was downloaded afresh every time the page
 * opened (Daily is where it opens), ~3 s from AnimeThemes each time (owner, 2026-12-05: "takes
 * forever to load the song"). About 3.5 MB each.
 */
const songsKept = new Map<string, { bytes: ArrayBuffer; type: string }>();
const SONGS_KEPT = 12;
function keepSong(audio: string, song: { bytes: ArrayBuffer; type: string }) {
	songsKept.delete(audio);
	songsKept.set(audio, song);
	while (songsKept.size > SONGS_KEPT) songsKept.delete(songsKept.keys().next().value!);
}

/*
 * The day's song is also kept on disk, beside the library (owner, 2026-12-05: "have it stay
 * downloaded so it doesn't load every time"): downloaded once, when Games opens, and read from
 * there after that, even after Catalog restarts. The last few days' are kept.
 */
const SONG_DIR = join(dirname(dbPath), 'anisong-daily');
const DAYS_KEPT = 3;
const songFile = (audio: string) => join(SONG_DIR, audio.replace(/[^a-zA-Z0-9._-]/g, '_'));

function songOnDisk(audio: string): { bytes: ArrayBuffer; type: string } | null {
	try {
		const file = songFile(audio);
		if (!existsSync(file)) return null;
		const data = readFileSync(file);
		const type = audio.endsWith('.webm') ? 'audio/webm' : 'audio/ogg';
		return { bytes: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer, type };
	} catch {
		return null;
	}
}

function saveSongToDisk(audio: string, song: { bytes: ArrayBuffer }) {
	try {
		mkdirSync(SONG_DIR, { recursive: true });
		writeFileSync(songFile(audio), Buffer.from(song.bytes));
		const files = readdirSync(SONG_DIR)
			.map((name) => ({ name, at: statSync(join(SONG_DIR, name)).mtimeMs }))
			.sort((a, b) => b.at - a.at);
		for (const old of files.slice(DAYS_KEPT)) unlinkSync(join(SONG_DIR, old.name));
	} catch {}
}

function fetchSound(token: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
	let sound = sounds.get(token);
	const daily = Boolean(rounds.get(token)?.daily);
	const kept = sound ? undefined : (songsKept.get(rounds.get(token)?.theme.audio ?? '') ?? (daily ? songOnDisk(rounds.get(token)!.theme.audio) : null));
	if (kept) {
		arrived.add(token);
		sound = Promise.resolve(kept);
		sounds.set(token, sound);
	}
	if (!sound) {
		const round = rounds.get(token);
		sound = round
			? downloadSong(round.theme.audio)
					.then((got) => {
						(got ? arrived : missing).add(token);
						if (got) keepSong(round.theme.audio, got);
						if (got && daily) saveSongToDisk(round.theme.audio, got);
						if (!got) failedAudio.set(round.theme.audio, Date.now());
						return got;
					})
			: Promise.resolve(null);
		sounds.set(token, sound);
	}
	return sound;
}

/**
 * A song from AnimeThemes, asked a second time when the first try fails or stalls: its file server
 * often answers a moment later (a busy evening, 2026-12-06). 12 s a try.
 */
async function downloadSong(audio: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
	for (let tries = 0; tries < 2; tries++) {
		if (tries) await sleep(800);
		try {
			const answer = await fetch(AUDIO + encodeURIComponent(audio), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12_000) });
			if (answer.status === 404) return null;
			if (answer.ok) return { bytes: await answer.arrayBuffer(), type: answer.headers.get('Content-Type') ?? 'audio/ogg' };
		} catch {}
	}
	return null;
}

/** A round made ahead and never handed out is let go after this, with its song (memory). */
const READY_LIFE = 20 * 60_000;

/** The rounds kept ready for a level and kind of song, without any whose song didn't come. */
function readyFor(key: string): string[] {
	const list = (ready.get(key) ?? []).filter((token) => {
		const round = rounds.get(token);
		if (round && Date.now() - round.at > READY_LIFE) {
			rounds.delete(token);
			sounds.delete(token);
			arrived.delete(token);
		}
		return rounds.has(token) && !missing.has(token);
	});
	ready.set(key, list);
	return list;
}

function prepare(level: Level, kinds: Kinds, want = 1, grow = true, streak = 0) {
	const key = cycleKey(currentProfile(), 'anisong', `${level}|${kinds}`);
	const list = readyFor(key);
	const plan = themePlan(level, kinds, grow, streak);
	if (!('choices' in plan)) return;
	const eligible = new Set(plan.choices.map((theme) => theme.show));
	for (let i = list.length - 1; i >= 0; i--) if (!eligible.has(rounds.get(list[i])!.show.id)) list.splice(i, 1);
	while (list.length < want) {
		const reserved = new Set(list.map((token) => showOf(plan.pool, rounds.get(token)!.show.id)));
		const choices = plan.choices.filter((theme) => !reserved.has(showOf(plan.pool, theme.show)));
		if (!choices.length) return;
		const made = makeRound(level, plan.pool, choices);
		list.push(made.token);
		void fetchSound(made.token);
	}
}

/** A round: one made ahead if there is one (its song already here if possible), and more are made. */
export function newRound(level: Level, kinds: Kinds, streak = 0): RoundAnswer {
	const key = cycleKey(currentProfile(), 'anisong', `${level}|${kinds}`);
	const plan = themePlan(level, kinds, true, streak);
	if (!('choices' in plan)) return plan;
	const eligible = new Set(plan.choices.map((theme) => theme.show));
	const list = readyFor(key).filter((token) => eligible.has(rounds.get(token)!.show.id));
	ready.set(key, list);
	const early = list.find((token) => arrived.has(token)) ?? list[0];
	if (early) list.splice(list.indexOf(early), 1);
	const round = early ? rounds.get(early) : undefined;
	// Its clock starts now it's played: one made hours ahead was cleared by makeRound's tidy-up
	// below just after being handed out, and the page got no choices (4.10.0, report #77).
	if (round) round.at = Date.now();
	const answer = early && round ? { token: early, type: round.theme.type } : makeRound(level, plan.pool, plan.choices);
	savePick(key, plan.cycle, showOf(plan.pool, rounds.get(answer.token)!.show.id), plan.reset);
	void fetchSound(answer.token);
	// (Made for the next streak count: the one after this round, if it's guessed.)
	prepare(level, kinds, READY_PLAYING, true, streak + 1);
	return answer;
}

/** A round's song, from memory when it was downloaded ahead; null for a token that isn't a round. */
export async function soundOf(token: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
	if (!rounds.has(token)) return null;
	const sound = await fetchSound(token);
	// Handed over once: the page keeps it decoded, and memory isn't held for songs already played.
	sounds.delete(token);
	arrived.delete(token);
	return sound;
}

/*
 * One show, however many seasons: Attack on Titan is in Easy's list six times (Season 2, Season 3,
 * Final Season…), and each counted as its own anime for "not again until everything's been
 * played", so the same show came twice in one streak (owner, 2026-12-06). Each show is counted
 * under its list's first (best known) entry with the same name, as the guesses already count it.
 */
const franchises = new WeakMap<Pool, Map<number, number>>();
function franchiseOf(pool: Pool): Map<number, number> {
	const kept = franchises.get(pool);
	if (kept) return kept;
	const first: Show[] = [];
	const map = new Map<number, number>();
	for (const show of pool.shows) {
		const same = first.find((one) => names(one).some((a) => names(show).some((b) => sameShowByName(a, b))));
		if (same) map.set(show.id, same.id);
		else {
			first.push(show);
			map.set(show.id, show.id);
		}
	}
	franchises.set(pool, map);
	return map;
}
const showOf = (pool: Pool, id: number) => franchiseOf(pool).get(id) ?? id;

function themePlan(level: Level, kinds: Kinds, grow = true, streak = 0): Exclude<RoundAnswer, { token: string }> | { choices: Theme[]; reset: boolean; cycle: Cycle; pool: Pool } {
	const pool = poolFor(level, grow, streak);
	// Only as far as the streak reaches (see lastPage).
	const reach = lastPage(level, streak);
	const within = level === 'mine' || level === 'niche' ? null : new Set((pool?.shows ?? []).filter((s) => (s.page ?? 0) <= reach).map((s) => s.id));
	const fits = (pool?.themes ?? []).filter((t) => (kinds === 'both' || t.type.toLowerCase() === kinds) && (!within || within.has(t.show)));
	const shows = new Set(fits.map((t) => t.show));
	// "My anime" can start with a few (the rest are still being matched); a level wants a few more.
	if (shows.size < (level === 'mine' ? 4 : 8)) {
		if (!pool?.done || building.has(level)) return { waiting: true as const, have: shows.size, progress: progressOf(level) };
		if (shows.size === 0) return { empty: true as const };
	}
	const cycle = readCycle(cycleKey(currentProfile(), 'anisong', `${level}|${kinds}`));
	const { choices, reset } = cycleChoices(fits, (t) => showOf(pool!, t.show), cycle, Boolean(pool?.done && !building.has(level)));
	for (const [audio, at] of failedAudio) if (Date.now() - at > 5 * 60_000) failedAudio.delete(audio);
	const usable = choices.filter(t => !failedAudio.has(t.audio));
	if (!usable.length) return { waiting: true as const, have: shows.size, progress: progressOf(level) };
	return { choices: usable, reset, cycle, pool: pool! };
}

function makeRound(level: Level, pool: Pool, choices: Theme[]): { token: string; type: 'OP' | 'ED' } {
	const theme = choices[Math.floor(Math.random() * choices.length)];
	const show = pool.shows.find((s) => s.id === theme.show)!;

	for (const [token, round] of rounds) {
		if (Date.now() - round.at > ROUND_LIFE) {
			rounds.delete(token);
			sounds.delete(token);
			arrived.delete(token);
			missing.delete(token);
		}
	}
	const token = randomBytes(9).toString('base64url');
	rounds.set(token, { theme, show, level, at: Date.now() });
	return { token, type: theme.type };
}

/** Four choices for easy mode: the right answer shuffled in with three wrong ones from the same pool. */
export function choicesFor(token: string): Choice[] | undefined {
	const round = rounds.get(token);
	if (!round) return undefined;
	if (round.daily) return round.daily.choices;
	const right = asChoice(round.show);
	const pool = [...(saved(round.level)?.pool.shows ?? [])].filter(s => s.id !== round.show.id && !names(s).some(a => names(round.show).some(b => sameShowByName(a, b))));
	for (let i = pool.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[pool[i], pool[j]] = [pool[j], pool[i]];
	}
	const choices = [right];
	for (const show of pool) {
		const choice = asChoice(show);
		if (choices.some(c => sameShowByName(c.name, choice.name))) continue;
		choices.push(choice);
		if (choices.length === 4) break;
	}
	if (choices.length < 4) return [];
	for (let i = choices.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[choices[i], choices[j]] = [choices[j], choices[i]];
	}
	return choices;
}

/** The sound file's address for a round, or undefined for a token that isn't one. */
export function audioOf(token: string): string | undefined {
	const round = rounds.get(token);
	return round ? AUDIO + encodeURIComponent(round.theme.audio) : undefined;
}

export type Answer = {
	id: number;
	title: string;
	other: string | null;
	cover: string | null;
	year: number | null;
	theme: string;
	song: string | null;
	artist: string | null;
};

function answerOf(round: Round): Answer {
	const { show, theme } = round;
	const display = asChoice(show);
	return {
		id: show.id,
		title: display.name,
		other: display.other,
		cover: show.cover,
		year: show.year,
		theme: theme.type === 'OP' ? 'Opening' : 'Ending',
		song: theme.song,
		artist: theme.artist
	};
}

const names = (show: Show) => [show.english, show.romaji].filter((n): n is string => Boolean(n));

/**
 * The name without its season words: "Season 3", "2nd Season", "Second Season", "Part 2", and
 * "The Final Season" whole ("Shingeki no Kyojin: The" was left once only "Final Season" went).
 */
export function baseAnimeName(title: string) {
	return title.replace(/\s*[:—–-]?\s+(?:the\s+)?(?:(?:\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|final)\s+season|(?:season|part|cour)\s+(?:\d+|[IVX]+))\b.*$/i, '').trim() || title;
}

const comparableName = (name: string) => normalizeTitle(withoutQualifier(name));

/** Every show's name without its season words, across the levels' lists; made again when a list grows. */
let baseNames: { from: number; names: Set<string> } | null = null;
let listsChanged = 0;

function knownBaseNames(): Set<string> {
	if (baseNames?.from === listsChanged) return baseNames.names;
	const found = new Set<string>();
	for (const show of allShows().values()) for (const name of names(show)) found.add(comparableName(baseAnimeName(name)));
	baseNames = { from: listsChanged, names: found };
	return found;
}

/**
 * A bare sequel number at the end ("One Punch Man 3", "Mob Psycho 100 III") taken off, but only
 * when what's left is the show's other name or another show's: so "Mob Psycho 100" and "86" keep
 * their numbers (owner, 2026-12-03: One Punch Man's other name still said it was the third).
 */
function withoutSequelNumber(name: string, otherName: string | null): string {
	const bare = name.replace(/\s+(?:[2-9]|II|III|IV|V|VI|VII)$/, '').trim();
	if (bare === name || !bare) return name;
	const wanted = comparableName(bare);
	if (otherName && comparableName(baseAnimeName(otherName)) === wanted) return bare;
	return knownBaseNames().has(wanted) ? bare : name;
}

function asChoice(show: Show): Choice {
	const english = show.english ? withoutSequelNumber(baseAnimeName(show.english), show.romaji) : null;
	const romaji = withoutSequelNumber(baseAnimeName(show.romaji), show.english);
	const name = english ?? romaji;
	// The other name only when it says something different, not the same words spelled another way.
	const other = comparableName(romaji) !== comparableName(name) ? romaji : null;
	return { id: show.id, name, other, cover: show.cover };
}

/**
 * A guess (an AniList id from the names list) or a give-up (null). Another season of the same
 * show counts: "Attack on Titan" for Season 3's opening is right. By name first; when the names
 * don't say (Noragami and Noragami Aragoto), AniList's season links decide.
 */
export async function guess(token: string, id: number | null): Promise<{ right: boolean; answer?: Answer } | undefined> {
	const round = rounds.get(token);
	if (!round) return undefined;
	if (id === null) return { right: false, answer: answerOf(round) };
	const guessed = allShows().get(id);
	let right =
		id === round.show.id ||
		(guessed !== undefined && names(guessed).some((a) => names(round.show).some((b) => sameShowByName(a, b))));
	if (!right && !anilistResting()) {
		const roots = await showRoots([id, round.show.id]).catch(() => null);
		right = Boolean(roots && roots.get(id) === roots.get(round.show.id));
	}
	return right ? { right, answer: answerOf(round) } : { right };
}

function allShows(): Map<number, Show> {
	const all = new Map<number, Show>();
	for (const { value } of LEVELS) for (const show of saved(value)?.pool.shows ?? []) all.set(show.id, show);
	return all;
}

/** Every anime the guess box can offer: all the levels' lists together, so the box doesn't hint at the level. */
export function guessNames(): { id: number; name: string; other: string | null }[] {
	const unique = new Map<string, ReturnType<typeof asChoice>>();
	for (const show of allShows().values()) {
		const choice = asChoice(show);
		if (!unique.has(choice.name)) unique.set(choice.name, choice);
	}
	return [...unique.values()].map(({ id, name, other }) => ({ id, name, other }));
}

/* ------------------------------------------------------------------ the moon's train */

/*
 * The easter egg (owner, 2026-12-06): the moon clicked seven times sends the train past with the
 * answer on its flag, in Endless only, once per streak. A streak is the page's: it makes a new
 * streak id each time its streak starts again from nothing (a lost round, a new level or way of
 * answering, a fresh page), and an id that's had its flag never gets another. So more clicks, a
 * reload or a new round don't bring the train back; only losing the streak does.
 */
const flagsShown = new Map<number, Set<string>>();

export function flagFor(token: string, streak: string): { name: string } | { refused: 'used' | 'round' } {
	const round = rounds.get(token);
	if (!round || round.daily || !/^[A-Za-z0-9_-]{8,40}$/.test(streak)) return { refused: 'round' };
	const profile = currentProfile();
	const used = flagsShown.get(profile) ?? new Set<string>();
	flagsShown.set(profile, used);
	if (used.has(streak)) return { refused: 'used' };
	used.add(streak);
	while (used.size > 500) used.delete(used.values().next().value!);
	return { name: asChoice(round.show).name };
}

/* ------------------------------------------------------------------ best streaks */

/** This profile's best streak per level and way of answering: {"easy|choice": 7} (gameScores.ts). */
export function bestStreaks(): Record<string, number> {
	return bestsUnder('anisong|');
}

export function noteStreak(level: Level, mode: Mode, streak: number): Record<string, number> {
	noteBest(`anisong|${level}|${mode}`, streak);
	return bestStreaks();
}

export const isLevel = (value: unknown): value is Level => LEVELS.some((l) => l.value === value);
export const isKinds = (value: unknown): value is Kinds => value === 'op' || value === 'ed' || value === 'both';

type DailyPick = { show: Show; theme: Theme; choices: Choice[] };
type DailyPlay = { date: string; wrong: { id: number; name: string }[]; mode?: Mode; done: boolean; won: boolean; streak: number };
const dailyTokens = new Map<number, string>();
const dailyGuesses = new Set<number>();

function savedDaily(): DailyPlay | undefined {
	try { return JSON.parse(mine('animeToday') ?? 'null') ?? undefined; } catch { return undefined; }
}

function dailyState(round: Round, play: DailyPlay | undefined, mode: Mode) {
	const current = play?.date === round.daily!.date ? play : undefined;
	return {
		mode: current?.mode,
		wrong: current?.wrong.map((item) => item.name) ?? [],
		won: current?.won ?? false,
		answer: current?.done ? answerOf(round) : null,
		streak: current?.done
			? (current.mode === mode ? current.streak : 0)
			: current?.streak ?? (play?.won && play.date === yesterday(round.daily!.date) && play.mode === mode ? play.streak : 0),
		best: bestOf(`anisong-day|easy|${mode}`)
	};
}

export function dailyRound(mode: Mode) {
	const date = today();
	const profile = currentProfile();
	let token = dailyTokens.get(profile);
	let round = token ? rounds.get(token) : undefined;
	if (!round || round.daily?.date !== date) {
		const key = 'anisong-daily1';
		const pinned = getOrderCache(key)?.value as { date: string; pick: DailyPick } | undefined;
		let pick = pinned?.date === date ? pinned.pick : undefined;
		if (!pick) {
			const pool = poolFor('easy');
			const theme = pool && dailyTheme(pool, date);
			if (!pool || !theme) return { waiting: true, have: 0, progress: progressOf('easy') };
			const made = makeRound('easy', pool, [theme]);
			const choices = choicesFor(made.token) ?? [];
			pick = { theme, show: rounds.get(made.token)!.show, choices };
			rounds.delete(made.token);
			saveOrderCache(key, { date, pick }, Date.now());
		}
		if (token) { rounds.delete(token); sounds.delete(token); arrived.delete(token); missing.delete(token); }
		token = randomBytes(9).toString('base64url');
		round = { theme: pick.theme, show: pick.show, level: 'easy', at: Date.now(), daily: { date, profile, choices: pick.choices } };
		rounds.set(token, round);
		dailyTokens.set(profile, token);
		// Its song starts coming now, before the page asks for it.
		void fetchSound(token);
	}
	round.at = Date.now();
	const play = savedDaily();
	const answeredAs = play?.date === date ? play.mode ?? mode : mode;
	return { token, type: round.theme.type, choices: round.daily!.choices, daily: dailyState(round, play, answeredAs) };
}

/*
 * Which anime a day's song is from: every one of the 200 best known (Easy's own AniList pages, a
 * show and its seasons counting once) before any comes again, then the next 50 best known, and so
 * on, never one already had (owner, 2026-12-06: "start with the 200 first most popular anime then
 * expand to the next 50 … i dont want it to just reset when it hits day 200"). It was a song picked
 * by the date from the 200, so any could come back the next week. The shows already had are kept
 * on this computer (`anisong-daily-used1`); the date orders the ones left, so two computers that
 * have had the same days pick the same show. Past the 3,000 best known it starts over.
 */
const DAILY_USED = 'anisong-daily-used1';
const DAILY_LAST_PAGE = 60;

function dailyTheme(pool: Pool, date: string): Theme | null {
	const used = new Set((getOrderCache(DAILY_USED)?.value as number[] | undefined) ?? []);
	const pageOf = (show: Show) => show.page ?? PAGES.easy.to;
	for (let reach = PAGES.easy.to; reach <= DAILY_LAST_PAGE; reach++) {
		if (reach > pool.page) {
			// The list doesn't go this far yet: made on to the next page (the day waits for it).
			void build('easy', false, Infinity, reach);
			return null;
		}
		const left = pool.shows.filter((show) => showOf(pool, show.id) === show.id && pageOf(show) <= reach && !used.has(show.id));
		if (!left.length) continue;
		const franchise = left.sort((a, b) => seed(`${date}|${a.id}`) - seed(`${date}|${b.id}`))[0].id;
		const themes = pool.themes
			.filter((theme) => showOf(pool, theme.show) === franchise)
			.sort((a, b) => a.show - b.show || a.audio.localeCompare(b.audio));
		if (!themes.length) continue;
		saveOrderCache(DAILY_USED, [...used, franchise], Date.now());
		return themes[seed(date) % themes.length];
	}
	// Every one had: round again from the 200.
	saveOrderCache(DAILY_USED, [], Date.now());
	return used.size ? dailyTheme(pool, date) : null;
}

/** The day's song downloaded ahead (Games opens it), so Daily plays at once. */
export function warmDaily(): void {
	const round = dailyRound('choice');
	if ('token' in round && round.token) void fetchSound(round.token);
}

export function isDailyRound(token: string): boolean {
	return Boolean(rounds.get(token)?.daily);
}

export async function guessDaily(token: string, id: number | null, mode: Mode) {
	const round = rounds.get(token);
	const profile = currentProfile();
	if (!round?.daily || round.daily.profile !== profile || round.daily.date !== today() || dailyGuesses.has(profile)) return;
	const previous = savedDaily();
	const existing = previous?.date === round.daily.date ? previous : undefined;
	if (existing?.done) return dailyState(round, existing, existing.mode ?? mode);
	const answeredAs = existing?.mode ?? mode;
	if (mode !== answeredAs || (mode === 'choice' && !round.daily.choices.length)) return;
	const candidate = id === null ? undefined : mode === 'choice' ? round.daily.choices.find((choice) => choice.id === id) : allShows().get(id);
	if (id !== null && (!candidate || existing?.wrong.some((item) => item.id === id))) return;
	dailyGuesses.add(profile);
	try {
		const result = await guess(token, id);
		if (!result || round.daily.date !== today()) return;
		const wrong = existing?.wrong ?? [];
		if (!result.right && candidate && id !== null) wrong.push({ id, name: 'name' in candidate ? candidate.name : asChoice(candidate).name });
		const done = result.right || id === null || mode === 'choice' || wrong.length >= 3;
		const carried = existing?.streak ?? (previous?.won && previous.date === yesterday(round.daily.date) && previous.mode === mode ? previous.streak : 0);
		const streak = done ? (result.right ? carried + 1 : 0) : carried;
		const play = { date: round.daily.date, mode, wrong, done, won: result.right, streak };
		setMine({ animeToday: JSON.stringify(play) });
		if (result.right) noteBest(`anisong-day|easy|${mode}`, streak);
		return dailyState(round, play, mode);
	} finally {
		dailyGuesses.delete(profile);
	}
}
