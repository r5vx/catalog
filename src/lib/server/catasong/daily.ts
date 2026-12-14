/**
 * Catasong's daily song: one song a day for each genre. It's heard for 0.1 s, then 0.5, 2, 8 and
 * 16 s after each miss or skip. A guess of the right artist but the wrong song shows yellow.
 *
 * Songs come from Deezer's public API (no key): a Deezer genre's chart (200 songs), or for
 * genres Deezer doesn't list (Phonk, K-Pop, or anything typed in), the songs of the first two
 * public playlists its search finds by that name. Every song has a 30 s preview (MP3).
 * The day's song is picked once and kept (`catasong-day1|<date>|<genre>`), and a genre's songs
 * don't come again until every one of them has (see songOfTheDay). Preview links expire, so they're asked for fresh each time
 * and passed on by /api/catasong/audio (the page never sees which song it is).
 *
 * Today's guesses (catasongToday) and each genre's days played, won and streak (catasongStats)
 * are kept on this computer for each profile (gameScores.ts), so a reload or another device of
 * the same person keeps the game. Best streaks are kept by way of answering (multiple choice or
 * typed): a day played the other way starts a new streak.
 */
import { randomBytes } from 'node:crypto';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { readSettings, updateSettings } from '../settings';
import { bestOf, currentStreaks, mine, noteBest, setMine, type Mode } from '../gameScores';
import { currentProfile } from '../profile';
import { rankSongMatches } from '../../gameSearch';
import { cycleChoices } from './cycle';
import { cycleKey, readCycle, savePick } from './history';

const DEEZER = 'https://api.deezer.com';
export const STEPS = [0.1, 0.5, 2, 8, 16];

/** Deezer's own genres, by Catasong's key. */
const CHART_GENRES: Record<string, { id: number; label: string }> = {
	rap: { id: 116, label: 'Rap' },
	rock: { id: 152, label: 'Rock' },
	all: { id: 0, label: 'All' },
	pop: { id: 132, label: 'Pop' },
	rnb: { id: 165, label: 'R&B' },
	dance: { id: 113, label: 'Dance' },
	electro: { id: 106, label: 'Electro' },
	alternative: { id: 85, label: 'Alternative' },
	metal: { id: 464, label: 'Metal' },
	country: { id: 84, label: 'Country' },
	latin: { id: 197, label: 'Latin' },
	reggaeton: { id: 122, label: 'Reggaeton' },
	soul: { id: 169, label: 'Soul & Funk' },
	jazz: { id: 129, label: 'Jazz' },
	blues: { id: 153, label: 'Blues' },
	folk: { id: 466, label: 'Folk' },
	reggae: { id: 144, label: 'Reggae' },
	classical: { id: 98, label: 'Classical' },
	films: { id: 173, label: 'Films & Games' },
	african: { id: 2, label: 'African' },
	asian: { id: 16, label: 'Asian' },
	brazilian: { id: 75, label: 'Brazilian' },
	indian: { id: 81, label: 'Indian' },
	christian: { id: 186, label: 'Christian' }
};

/** Genres found by playlist search, by key → what's searched. */
const SEARCH_GENRES: Record<string, string> = {
	phonk: 'Phonk',
	kpop: 'K-Pop',
	drill: 'Drill',
	ukdrill: 'UK Drill',
	trap: 'Trap',
	edm: 'EDM',
	lofi: 'Lo-fi',
	emo: 'Emo',
	punk: 'Punk',
	poppunk: 'Pop Punk',
	grunge: 'Grunge',
	hyperpop: 'Hyperpop',
	disco: 'Disco',
	synthwave: 'Synthwave',
	afrobeats: 'Afrobeats',
	house: 'House Music',
	dubstep: 'Dubstep',
	techno: 'Techno',
	dnb: 'Drum and Bass',
	indie: 'Indie Rock',
	shoegaze: 'Shoegaze',
	metalcore: 'Metalcore',
	funk: 'Funk',
	blues: 'Blues',
	folk: 'Folk',
	reggaeton: 'Reggaeton',
	jpop: 'J-Pop',
	soundtracks: 'Movie Soundtracks',
	anime: 'Anime songs',
	'80s': '80s hits',
	'90s': '90s hits',
	'2000s': '2000s hits'
};

export const MAIN_GENRES = ['rap', 'rock', 'pop'];
export const DAILY_GENRES = ['rap', 'rock', 'pop'];

const featured = ['rap', 'rock', 'pop', 'all', 'rnb', 'metal', 'country', 'kpop', 'phonk', 'drill', 'trap', 'edm', 'games'];
const curated: Record<string, number[]> = {
	games: [2239340967, 413935242, 3190994161, 3190991591, 3765726752, 3947010221, 1046366092, 4602681, 67770820, 2192588837, 3627500492, 3905421581],
	phonk: [1617024092, 1655692952, 1776184957, 1670910022, 1413655312, 2309690385, 1449834282, 1526560062, 1826889007, 1425993232],
	'2010s': [602092492, 17135111, 16670786, 17135108, 1174602992, 602092412, 14525574, 10496671, 70403437, 12660659, 92734438, 655095912, 112662366, 65759979, 129310248, 99625792, 629899852, 447098092, 100598482, 10271484, 7063920, 119615552, 561856742]
};

export function genreList(): { key: string; label: string }[] {
	return featured.map(key => ({ key, label: CHART_GENRES[key]?.label ?? ({ games: 'Video Game Music', '2010s': '2010s Pop' }[key] || SEARCH_GENRES[key]) }));
}

export function allGenres(): { key: string; label: string }[] {
	const out: { key: string; label: string }[] = [];
	const seen = new Set<string>();
	const add = (key: string, label: string) => {
		if (!key || !label || seen.has(key)) return;
		seen.add(key);
		out.push({ key, label });
	};
	for (const g of genreList()) add(g.key, g.label);
	for (const [k, v] of Object.entries(CHART_GENRES)) add(k, v.label);
	for (const [k, label] of Object.entries(SEARCH_GENRES)) add(k, label);
	return out;
}

/** A typed-in genre's key: "q:" and the words, lower case. */
const typedGenre = (key: string) => (key.startsWith('q:') ? key.slice(2) : null);

export function isGenre(key: unknown): key is string {
	if (typeof key !== 'string') return false;
	if (featured.includes(key) || key in CHART_GENRES || key in SEARCH_GENRES) return true;
	const typed = typedGenre(key);
	return typed !== null && /^[a-z0-9 &'+-]{2,30}$/.test(typed) && typed.trim() === typed;
}

export function genreLabel(key: string): string {
	const typed = typedGenre(key);
	if (typed) return typed.replace(/\b\w/g, (letter) => letter.toUpperCase());
	return allGenres().find((g) => g.key === key)?.label ?? key;
}

/** What a typed genre's key is (lower case, single spaces), or null when it can't be one. */
export function keyForTyped(text: string): string | null {
	const key = `q:${text.toLowerCase().replace(/\s+/g, ' ').trim()}`;
	const known = genreList().find((g) => `q:${g.label.toLowerCase()}` === key);
	if (known) return known.key;
	return isGenre(key) ? key : null;
}

/* ------------------------------------------------------------------ songs */

export type Song = { id: number; title: string; artist: string; artistId: number; cover: string | null; album: string | null };

type DeezerTrack = {
	id: number;
	title: string;
	readable?: boolean;
	preview?: string;
	/** Deezer's popularity: how much it's played. */
	rank?: number;
	artist: { id: number; name: string };
	album?: { title?: string; cover_medium?: string };
};

async function deezer<T>(path: string): Promise<T | null> {
	try {
		const response = await fetch(DEEZER + path, { signal: AbortSignal.timeout(10_000) });
		if (!response.ok) return null;
		const payload = (await response.json()) as T & { error?: unknown };
		return payload.error ? null : payload;
	} catch {
		return null;
	}
}

const toSong = (t: DeezerTrack): Song => ({
	id: t.id,
	title: t.title,
	artist: t.artist.name,
	artistId: t.artist.id,
	cover: t.album?.cover_medium ?? null,
	album: t.album?.title ?? null
});

const POOL_KEEP = 3 * 24 * 60 * 60 * 1000;
/** How many of a genre's songs a day's song is picked from: the most played on Deezer. */
const POOL_SIZE = 120;

/** How many songs Endless picks from: the daily list's kind of songs, more of them. */
const WIDE_SIZE = 400;

/** Mainstream US/English hit playlist searches for core chart genres (Deezer's global /chart is heavily French & Latin). */
const MAINSTREAM_PLAYLISTS: Record<string, string> = {
	all: 'Billboard Hot 100 Hits',
	rap: 'US Hip Hop Rap Hits',
	pop: '2010s Pop Hits Throwback',
	rock: 'Classic Rock Greatest Hits',
	rnb: 'Top R&B Hits',
	country: 'Top Country Hits USA',
	metal: 'Greatest Metal Hits',
	alternative: 'Alternative Rock Hits',
	dance: 'Top Dance Hits',
	electro: 'Top Electronic Hits'
};

const FOREIGN_GENRES = new Set(['latin', 'reggaeton', 'kpop', 'asian', 'african', 'brazilian', 'indian', 'anime']);

const NON_ENGLISH_MARKERS = /[¿¡ñÑçÇ]|[^\u0000-\u024F\u2000-\u206F]|\b(?:el|la|los|las|una|del|por|para|con|que|como|pero|sin|más|donde|cuando|noche|amor|corazón|vida|todo|nada|siempre|nunca|estoy|eres|quiero|tengo|contigo|conmigo|beso|perreo|bellaqueo|baila|les|des|avec|pour|dans|mais|tout|plus|toujours|jamais|coeur|cœur|nuit|vie|moi|toi|nous|vous|suis|est|sont|pas)\b/i;

function isLikelyEnglishMainstream(t: DeezerTrack): boolean {
	const text = `${t.title ?? ''} ${t.artist?.name ?? ''}`;
	if (NON_ENGLISH_MARKERS.test(text)) return false;
	return true;
}

/**
 * A genre's songs to pick from (kept 3 days), or [] when Deezer couldn't be asked. The daily
 * song comes from the 120 most played; Endless (`wide`) from the 400 most played of the chart
 * plus the genre's biggest playlists, so it doesn't run out.
 */
async function poolFor(key: string, wide = false): Promise<Song[]> {
	const fixed = curated[key];
	const cacheKey = key === 'games'
		? `${wide ? 'catasong-games-wide2' : 'catasong-games2'}|${key}`
		: fixed
			? `catasong-curated1|${key}`
			: `${wide ? 'catasong-wide3' : 'catasong-pool3'}|${key}`;
	const kept = getOrderCache(cacheKey);
	if (kept && Date.now() - kept.at < POOL_KEEP && (kept.value as Song[]).length) return kept.value as Song[];

	let tracks: DeezerTrack[] = [];
	const chart = CHART_GENRES[key];
	const mainstreamQuery = MAINSTREAM_PLAYLISTS[key];
	if (key === 'games') {
		// Combine iconic Video Game Soundtrack playlists with the curated classics so the pool has 80–150+ varied tracks
		const queries = ['Video Game Soundtracks', 'Best Video Game Music'];
		for (const q of queries) {
			const found = await deezer<{ data: { id: number; nb_tracks: number }[] }>(`/search/playlist?q=${encodeURIComponent(q)}&limit=10`);
			const lists = (found?.data ?? []).filter((p) => p.nb_tracks >= 25 && p.nb_tracks <= 1500).slice(0, 2);
			for (const list of lists) {
				tracks.push(...((await deezer<{ data: DeezerTrack[] }>(`/playlist/${list.id}/tracks?limit=150`))?.data ?? []));
			}
		}
		if (fixed) {
			const batch = await Promise.all(fixed.slice(0, 12).map((id) => deezer<DeezerTrack>(`/track/${id}`)));
			tracks.push(...batch.filter((track): track is DeezerTrack => Boolean(track?.artist)));
		}
	} else if (fixed) {
		for (let start = 0; start < fixed.length; start += 6) {
			const batch = await Promise.all(fixed.slice(start, start + 6).map(id => deezer<DeezerTrack>(`/track/${id}`)));
			tracks.push(...batch.filter((track): track is DeezerTrack => Boolean(track?.artist)));
		}
	} else if (mainstreamQuery) {
		// Pull from mainstream US/English hit playlists first so French/Latin global charts don't dominate Rap/Pop/All.
		const found = await deezer<{ data: { id: number; nb_tracks: number }[] }>(`/search/playlist?q=${encodeURIComponent(mainstreamQuery)}&limit=15`);
		const lists = (found?.data ?? []).filter((p) => p.nb_tracks >= 30 && p.nb_tracks <= 1500).slice(0, wide ? 4 : 3);
		for (const list of lists) {
			tracks.push(...((await deezer<{ data: DeezerTrack[] }>(`/playlist/${list.id}/tracks?limit=250`))?.data ?? []));
		}
		if (tracks.length < 40 && chart) {
			tracks.push(...((await deezer<{ data: DeezerTrack[] }>(`/chart/${chart.id}/tracks?limit=200`))?.data ?? []));
		}
	} else if (chart) tracks = (await deezer<{ data: DeezerTrack[] }>(`/chart/${chart.id}/tracks?limit=200`))?.data ?? [];
	if (!fixed && !chart && !mainstreamQuery) {
		const words = SEARCH_GENRES[key] ?? typedGenre(key) ?? key;
		const found = await deezer<{ data: { id: number; nb_tracks: number }[] }>(`/search/playlist?q=${encodeURIComponent(words)}&limit=15`);
		const lists = (found?.data ?? []).filter((p) => p.nb_tracks >= 30 && p.nb_tracks <= 3000).slice(0, wide ? 3 : 2);
		for (const list of lists) {
			tracks.push(...((await deezer<{ data: DeezerTrack[] }>(`/playlist/${list.id}/tracks?limit=300`))?.data ?? []));
		}
	}
	// Only the best known: filter out non-English tracks on English/mainstream genres, and require mainstream rank.
	const seen = new Set<number>();
	const base = tracks.filter((t) => t.readable !== false && t.preview && !seen.has(t.id) && seen.add(t.id));
	const filtered = !fixed && !FOREIGN_GENRES.has(key)
		? base.filter(isLikelyEnglishMainstream)
		: base;
	const chosen = filtered.length >= 25 ? filtered : base;
	const sorted = chosen.sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
	// For daily picks, stick to the top 80 most recognizable mainstream hits (vs 120) so niche tracks don't sneak in.
	const limit = wide ? WIDE_SIZE : Math.min(POOL_SIZE, 80);
	const songs = sorted.slice(0, limit).map(toSong);
	if (songs.length) saveOrderCache(cacheKey, songs, Date.now());
	return songs.length ? songs : ((kept?.value as Song[]) ?? []);
}

/**
 * The day in New York, YYYY-MM-DD: new songs come at midnight Eastern for everyone (owner,
 * 2026-11-26: "it should happen at 12am est"), not at each computer's own midnight.
 */
const RESET_ZONE = 'America/New_York';
export const today = (when = new Date()) => when.toLocaleDateString('en-CA', { timeZone: RESET_ZONE });
export function yesterday(date: string): string {
	const day = new Date(date);
	day.setUTCDate(day.getUTCDate() - 1);
	return day.toISOString().slice(0, 10);
}

/** A daily streak as it stands on `date`: over once a day was missed, though it's kept until the next game. */
export const streakOn = (date: string, { last, streak }: { last: string | null; streak: number }): number =>
	last === date || last === yesterday(date) ? streak : 0;

/** A number from text, so a day and genre always pick the same song. */
export function seed(text: string): number {
	let hash = 0x811c9dc5;
	for (const letter of text) {
		hash ^= letter.codePointAt(0)!;
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash;
}

const picking = new Map<string, Promise<Song | null>>();

/** Today's song for a genre, picked once and kept. */
export function songOfTheDay(key: string, date = today()): Promise<Song | null> {
	const dayKey = `${curated[key] ? 'catasong-day2' : 'catasong-day3'}|${date}|${key}`;
	const kept = getOrderCache(dayKey);
	if (kept) return Promise.resolve(kept.value as Song);
	const already = picking.get(dayKey);
	if (already) return already;
	const work = (async () => {
		const pool = await poolFor(key);
		if (!pool.length) return null;
		// Every song had so far, never again (it was the last 120 days'): the 120 most played first,
		// then 50 more by plays at a time from the wider list, as Guess the Anime goes past its 200
		// (owner, 2026-12-06). All had: round again.
		const usedKey = `catasong-used1|${key}`;
		const used = new Set(
			(getOrderCache(usedKey)?.value as number[] | undefined) ?? (getOrderCache(`catasong-recent1|${key}`)?.value as number[] | undefined) ?? []
		);
		let choices = pool.filter((s) => !used.has(s.id));
		if (!choices.length) {
			const wide = await poolFor(key, true);
			for (let size = POOL_SIZE + 50; !choices.length && size < wide.length + 50; size += 50) {
				choices = wide.slice(0, size).filter((s) => !used.has(s.id));
			}
		}
		if (!choices.length) {
			used.clear();
			choices = pool;
		}
		// The date orders what's left, so two computers that have had the same days pick the same song.
		const song = [...choices].sort((a, b) => seed(`${date}|${key}|${a.id}`) - seed(`${date}|${key}|${b.id}`))[0];
		saveOrderCache(dayKey, song, Date.now());
		saveOrderCache(usedKey, [...used, song.id].slice(-5000), Date.now());
		return song;
	})().finally(() => picking.delete(dayKey));
	picking.set(dayKey, work);
	return work;
}

const previews = new Map<number, { url: string; at: number }>();

/** A fresh preview address for today's song of a genre (Deezer's links stop working after a while). */
export async function previewOf(key: string): Promise<string | null> {
	const song = await songOfTheDay(key);
	if (!song) return null;
	const kept = previews.get(song.id);
	if (kept && Date.now() - kept.at < 10 * 60 * 1000) return kept.url;
	const track = await deezer<DeezerTrack>(`/track/${song.id}`);
	if (!track?.preview) return null;
	previews.set(song.id, { url: track.preview, at: Date.now() });
	return track.preview;
}

/** Songs for the guess box. */
export async function searchSongs(query: string) {
	const text = query.trim().slice(0, 150);
	if (text.length < 2) return [];
	const found = await deezer<{ data: DeezerTrack[] }>(`/search?q=${encodeURIComponent(text)}&limit=50`);
	if (!Array.isArray(found?.data)) return null;
	const tracks = found.data.map((t) => ({ id: t.id, title: t.title, artist: t.artist.name, artistId: t.artist.id }));
	return rankSongMatches(tracks, text, plainTitle);
}

/** Album covers for the page's background: the genre's, never today's song's own (it'd give it away). */
export async function coversFor(key: string): Promise<string[]> {
	const [pool, song] = await Promise.all([poolFor(key), songOfTheDay(key)]);
	const covers = [...new Set(pool.filter((s) => s.cover && s.album !== song?.album).map((s) => s.cover!))];
	for (let i = covers.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[covers[i], covers[j]] = [covers[j], covers[i]];
	}
	return covers.slice(0, 40);
}

/** Picks today's songs for the main genres in the background, so changing genre doesn't wait. */
export function warmMain() {
	for (const key of MAIN_GENRES) {
		void songOfTheDay(key).catch(() => null);
		// Endless's bigger list too (four Deezer asks per genre, kept 3 days).
		void poolFor(key, true).catch(() => null);
	}
}

export function volume(): number {
	const kept = Number(readSettings().catasongVolume);
	return Number.isFinite(kept) && readSettings().catasongVolume ? Math.min(1, Math.max(0, kept)) : 0.4;
}

export function setVolume(value: number) {
	updateSettings({ catasongVolume: String(Math.min(1, Math.max(0, value))) });
}

/* ------------------------------------------------------------------ guesses */

export type Try = { id?: number; text: string; verdict: 'wrong' | 'artist' | 'skip' };
/** `picked`: a multiple-choice pick was made, so the round counts as multiple choice. */
export type Play = { tries: Try[]; done: boolean; won: boolean; picked?: boolean };
type Today = { date: string; plays: Record<string, Play> };
/**
 * `mode`: how the current streak's days were played; `bests`: the best streak each way (the page
 * shows the one for how it's being played).
 */
export type Stats = { played: number; won: number; streak: number; best: number; last: string | null; mode?: Mode; bests?: Record<Mode, number> };

const modeOf = (play: Play): Mode => (play.picked ? 'choice' : 'typed');

function readToday(date: string): Today {
	try {
		const kept = JSON.parse(mine('catasongToday') ?? '') as Today;
		if (kept.date === date) return kept;
	} catch {
		/* none yet */
	}
	return { date, plays: {} };
}

function readStats(): Record<string, Stats> {
	try {
		return JSON.parse(mine('catasongStats') ?? '{}');
	} catch {
		return {};
	}
}

const emptyStats: Stats = { played: 0, won: 0, streak: 0, best: 0, last: null };

/** A name without what versions add: "(feat. …)", "(Remastered 2011)", "- Live", "(Slowed)". */
const plainTitle = (title: string) =>
	title
		.toLowerCase()
		.replace(/\s*[([].*?[)\]]/g, '')
		.replace(/\s+-\s+.*$/, '')
		.replace(/\bfeat\..*$/, '')
		.normalize('NFKD')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
const plainName = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');

export type Guess = { id: number; title: string; artist: string; artistId: number; cover?: string | null } | null;

export type TodayAnswer = {
	genre: string;
	label: string;
	date: string;
	play: Play;
	stats: Stats;
	answer: Song | null;
	msToNext: number;
	/** Four songs to pick from (Multiple choice), the right one among them. */
	choices: Guess[];
};

const asGuess = (song: Song): NonNullable<Guess> => ({ id: song.id, title: song.title, artist: song.artist, artistId: song.artistId, cover: song.cover });
const untried = (choices: Guess[], play: Play) => choices.filter(choice => choice && !play.tries.some(try_ => try_.id === choice.id || try_.text === `${choice.title} · ${choice.artist}`));

/**
 * Multiple choice (owner, 2026-11-29, as in Guess the Anime): the song and three others of the
 * genre, each by another artist (a wrong pick is never "right artist"), in an order from `seedText`.
 */
function choicesFor(song: Song, pool: Song[], seedText: string): Guess[] {
	const artists = new Set([plainName(song.artist)]);
	const others: Song[] = [];
	for (const other of [...pool].sort((a, b) => seed(`${seedText}|${a.id}`) - seed(`${seedText}|${b.id}`))) {
		if (others.length === 3) break;
		const artist = plainName(other.artist);
		if (other.id === song.id || other.artistId === song.artistId || artists.has(artist)) continue;
		artists.add(artist);
		others.push(other);
	}
	return [song, ...others].sort((a, b) => seed(`${seedText}|order|${a.id}`) - seed(`${seedText}|order|${b.id}`)).map(asGuess);
}

/** Today's four, worked out once and kept for the day (the genre's list can be refreshed meanwhile). */
async function todayChoices(key: string, song: Song, date: string): Promise<Guess[]> {
	const dayKey = `catasong-choices2|${date}|${key}`;
	const kept = getOrderCache(dayKey)?.value as Guess[] | undefined;
	if (kept?.length) return kept;
	const choices = choicesFor(song, await poolFor(key), `${date}|${key}`);
	if (choices.length > 1) saveOrderCache(dayKey, choices, Date.now());
	return choices;
}

/** How far New York's clock is ahead of UTC at that moment, in ms (negative: behind). */
function zoneOffset(at: number): number {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat('en-US', { timeZone: RESET_ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
			.formatToParts(new Date(at))
			.map((p) => [p.type, Number(p.value)])
	);
	return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(at / 1000) * 1000;
}

/** Until the next midnight in New York (right on the days the clocks change, too). */
export function msToMidnight(): number {
	const now = Date.now();
	const [y, m, d] = today(new Date(now)).split('-').map(Number);
	const wall = Date.UTC(y, m - 1, d + 1);
	const guess = wall - zoneOffset(now);
	return Math.max(1000, wall - zoneOffset(guess) - now);
}

/** Where today's game of a genre stands; the song itself only once it's over. */
export async function todayOf(key: string): Promise<TodayAnswer | null> {
	const date = today();
	const song = await songOfTheDay(key, date);
	if (date !== today()) return todayOf(key);
	if (!song) return null;
	const choices = await todayChoices(key, song, date);
	if (date !== today()) return todayOf(key);
	const play = readToday(date).plays[key] ?? { tries: [], done: false, won: false };
	const stats = readStats()[key] ?? emptyStats;
	const bests = { choice: bestOf(`catasong-day|${key}|choice`), typed: bestOf(`catasong-day|${key}|typed`) };
	return {
		genre: key,
		label: genreLabel(key),
		date,
		play,
		stats: { ...stats, streak: streakOn(date, stats), best: bests[stats.mode ?? 'typed'], bests },
		answer: play.done ? song : null,
		msToNext: msToMidnight(),
		choices: untried(choices, play)
	};
}

/** A guess (null skips). Right: the same song (or the same name by the same artist). Yellow: the right artist. */
export async function guessToday(key: string, guess: Guess, multiple = false): Promise<TodayAnswer | null> {
	const date = today();
	const song = await songOfTheDay(key, date);
	if (date !== today()) return todayOf(key);
	if (!song) return null;
	const state = readToday(date);
	const play = state.plays[key] ?? { tries: [], done: false, won: false };
	if (!play.done) {
		if (multiple && guess !== null) play.picked = true;
		judge(song, guess, play, multiple && guess !== null);
		state.plays[key] = play;
		const patch: { catasongToday: string; catasongStats?: string } = { catasongToday: JSON.stringify(state) };
		if (play.done) {
			const all = readStats();
			const before = all[key] ?? emptyStats;
			const mode = modeOf(play);
			// A streak goes on from yesterday only when it was played the same way.
			const goesOn = before.last === yesterday(date) && before.streak > 0 && (before.mode ?? mode) === mode;
			const streak = play.won ? (goesOn ? before.streak + 1 : 1) : 0;
			all[key] = {
				played: before.played + 1,
				won: before.won + (play.won ? 1 : 0),
				streak,
				best: 0,
				last: date,
				mode
			};
			patch.catasongStats = JSON.stringify(all);
			noteBest(`catasong-day|${key}|${mode}`, streak);
		}
		setMine(patch);
	}
	return todayOf(key);
}

/** One guess against a song: right ends the game; wrong, right-artist (yellow) or skipped adds a try. */
export function judge(song: Song, guess: Guess, play: Play, firstPickOnly = false) {
	if (guess && play.tries.some(try_ => try_.id === guess.id)) return;
	const sameArtist = guess !== null && (guess.artistId === song.artistId || plainName(guess.artist) === plainName(song.artist));
	const right = guess !== null && (guess.id === song.id || (sameArtist && plainTitle(guess.title) === plainTitle(song.title)));
	if (right) {
		play.done = true;
		play.won = true;
		return;
	}
	play.tries.push(
		guess === null ? { text: 'Skipped', verdict: 'skip' } : { id: guess.id, text: `${guess.title} · ${guess.artist}`, verdict: sameArtist ? 'artist' : 'wrong' }
	);
	if (firstPickOnly || play.tries.length >= STEPS.length) play.done = true;
}

/* ------------------------------------------------------------------ Endless */

/*
 * Endless: a random song, then another, as long as wanted, from the genre's wide list. Rounds
 * live on the server (the page only has a token); a profile goes through the whole genre pool
 * before a song can come up again. The streak counts songs got in a row, per profile and way of answering; the
 * best is kept per genre and way (gameScores.ts, boards "catasong|<genre>|<choice|typed>").
 */
type EndlessRound = { key: string; profile: number; song: Song; play: Play; at: number; choices: Guess[] };
const endlessRounds = new Map<string, EndlessRound>();

/**
 * `streak` is how many in a row in `mode` (the way the streak was played); `bests` the best each
 * way. The page shows the streak only while it's being played the same way.
 */
export type EndlessAnswer = { token: string; play: Play; answer: Song | null; streak: number; mode: Mode; best: number; bests: Record<Mode, number>; choices: Guess[] };

function endlessAnswer(token: string, round: EndlessRound): EndlessAnswer {
	const now = currentStreaks.get(`${round.profile}|catasong|${round.key}`) ?? { n: 0, mode: 'typed' as Mode };
	const bests = { choice: bestOf(`catasong|${round.key}|choice`), typed: bestOf(`catasong|${round.key}|typed`) };
	return {
		token,
		play: round.play,
		answer: round.play.done ? round.song : null,
		streak: now.n,
		mode: now.mode,
		best: bests[now.mode],
		bests,
		choices: untried(round.choices, round.play)
	};
}

export async function newEndless(key: string): Promise<EndlessAnswer | null> {
	const pool = await poolFor(key, true);
	if (!pool.length) return null;
	const profile = currentProfile();
	const historyKey = cycleKey(profile, 'catasong', key);
	const cycle = readCycle(historyKey);
	const { choices, reset } = cycleChoices(pool, (song) => song.id, cycle);
	const song = choices[Math.floor(Math.random() * choices.length)];
	savePick(historyKey, cycle, song.id, reset);
	for (const [old, round] of endlessRounds) if (Date.now() - round.at > 6 * 60 * 60 * 1000) endlessRounds.delete(old);
	const token = randomBytes(9).toString('base64url');
	const round: EndlessRound = { key, profile, song, play: { tries: [], done: false, won: false }, at: Date.now(), choices: choicesFor(song, choices.length >= 4 ? choices : pool, token) };
	endlessRounds.set(token, round);
	return endlessAnswer(token, round);
}

export function guessEndless(token: string, guess: Guess, multiple = false): EndlessAnswer | null {
	const round = endlessRounds.get(token);
	if (!round) return null;
	if (!round.play.done) {
		if (multiple && guess !== null) round.play.picked = true;
		judge(round.song, guess, round.play, multiple && guess !== null);
		if (round.play.done) {
			const mode = modeOf(round.play);
			const streakKey = `${round.profile}|catasong|${round.key}`;
			const before = currentStreaks.get(streakKey);
			const streak = round.play.won ? (before && before.mode === mode ? before.n : 0) + 1 : 0;
			currentStreaks.set(streakKey, { n: streak, mode });
			noteBest(`catasong|${round.key}|${mode}`, streak);
		}
	}
	return endlessAnswer(token, round);
}

/** A fresh preview address for an Endless round's song. */
export async function endlessPreview(token: string): Promise<string | null> {
	const round = endlessRounds.get(token);
	if (!round) return null;
	const kept = previews.get(round.song.id);
	if (kept && Date.now() - kept.at < 10 * 60 * 1000) return kept.url;
	const track = await deezer<DeezerTrack>(`/track/${round.song.id}`);
	if (!track?.preview) return null;
	previews.set(round.song.id, { url: track.preview, at: Date.now() });
	return track.preview;
}
