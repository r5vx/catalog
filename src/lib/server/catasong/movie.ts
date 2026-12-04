/**
 * Guess the Movie: six frames from one film. The first is seen, and each wrong guess or skip
 * shows the next; six tries in all. A guess of another film of the same series shows yellow.
 *
 * Frames are real frames of the film, from Film Grab (film-grab.com: an archive of stills taken
 * from the films themselves, 4,200+ films, 30–80 frames each). Framed uses ShotDeck, a paid
 * archive of the same kind. TMDB's backdrops were used first, but many are posters and publicity
 * art rather than frames (owner, 2026-12-03: "image 3 ... looks like a movie poster"), so a film
 * with no Film Grab page isn't used. Six of its frames are picked by the film's number, leaving
 * out the first and last few (title cards and credits), in an order of their own.
 *
 * Films are TMDB's most rated (discover by vote count, no documentaries or TV films): Easy is the
 * top 200, Normal the next 600, Hard the 1,600 after that; My movies is the library's films.
 * The day's film (the same on every computer, picked from Easy and Normal by the date) resets at
 * midnight New York time, as Catasong's songs do. Endless is a new film each time, with a streak.
 *
 * Everything about a round stays here: the page is only sent the frames it may see, and the film
 * once the round is over. Today's guesses and the stats are kept on this computer for each profile
 * (gameScores.ts), so a reload or another device of the same person keeps the game.
 */
import { randomBytes } from 'node:crypto';
import { getOrderCache, libraryFilmIds, saveOrderCache } from '../db/queries';
import { tmdbGet } from '../metadata/tmdb';
import { bestOf, bestsUnder, currentStreaks, mine, noteBest, setMine } from '../gameScores';
import { currentProfile } from '../profile';
import { msToMidnight, seed, today, yesterday } from './daily';

export const FRAMES = 6;
const FILM_GRAB = 'https://film-grab.com/wp-json/wp/v2/posts';
const POSTER_SIZE = 'https://image.tmdb.org/t/p/w342';
const THUMB_SIZE = 'https://image.tmdb.org/t/p/w92';
const DAY = 24 * 60 * 60 * 1000;

export const LEVELS = [
	{ value: 'easy', label: 'Easy', pages: [1, 10] },
	{ value: 'normal', label: 'Normal', pages: [11, 40] },
	{ value: 'hard', label: 'Hard', pages: [41, 120] },
	{ value: 'mine', label: 'My movies', pages: [0, 0] }
] as const;
export type Level = (typeof LEVELS)[number]['value'];
export const isLevel = (value: unknown): value is Level => LEVELS.some((level) => level.value === value);

/* ------------------------------------------------------------------ films */

type Listed = { id: number; title: string; release_date?: string; poster_path?: string | null };

/** One page of the most rated films (20), kept a month. */
async function listPage(page: number): Promise<Listed[]> {
	const key = `movie-game-page1|${page}`;
	const kept = getOrderCache(key);
	if (kept && Date.now() - kept.at < 30 * DAY) return kept.value as Listed[];
	const answer = await tmdbGet<{ results?: Listed[] }>('/discover/movie', {
		sort_by: 'vote_count.desc',
		include_adult: 'false',
		include_video: 'false',
		without_genres: '99,10770',
		'vote_count.gte': '300',
		page: String(page)
	});
	const films = (answer?.results ?? []).map(({ id, title, release_date, poster_path }) => ({ id, title, release_date, poster_path }));
	if (films.length) saveOrderCache(key, films, Date.now());
	return films;
}

export type Film = {
	id: number;
	title: string;
	year: number | null;
	poster: string | null;
	director: string | null;
	collection: number | null;
	/** Six frame addresses, hardest first; empty when the film hasn't six. */
	frames: string[];
};

/* ------------------------------------------------------------------ Film Grab */

/** A name to match Film Grab's titles with TMDB's: lower case, "&" as "and", no punctuation or leading "The". */
const matchName = (title: string) =>
	title
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/&/g, ' and ')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim()
		.replace(/^(the|a|an) /, '');

/** Film Grab's titles come as HTML ("Ocean&#8217;s Eleven"). */
const unescape = (html: string) =>
	html
		.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
		.replace(/&amp;/g, '&')
		.replace(/&quot;/g, '"')
		.replace(/&#039;|&apos;/g, "'");

let indexWork: Promise<Record<string, number[]>> | null = null;

/** Every Film Grab post's number by its title's match name (kept a week; ~43 small asks to make). */
function filmGrabIndex(): Promise<Record<string, number[]>> {
	const key = 'movie-game-filmgrab-index1';
	const kept = getOrderCache(key);
	if (kept && Date.now() - kept.at < 7 * DAY) return Promise.resolve(kept.value as Record<string, number[]>);
	indexWork ??= (async () => {
		const index: Record<string, number[]> = {};
		const page = async (n: number) => {
			const response = await fetch(`${FILM_GRAB}?per_page=100&page=${n}&_fields=id,title`, { signal: AbortSignal.timeout(20_000) });
			if (!response.ok) return { posts: [] as { id: number; title: { rendered: string } }[], pages: 0 };
			return { posts: (await response.json()) as { id: number; title: { rendered: string } }[], pages: Number(response.headers.get('x-wp-totalpages')) || 0 };
		};
		const first = await page(1);
		const rest: number[] = [];
		for (let n = 2; n <= first.pages; n++) rest.push(n);
		const all = [first];
		// Four at a time.
		for (let i = 0; i < rest.length; i += 4) all.push(...(await Promise.all(rest.slice(i, i + 4).map((n) => page(n).catch(() => ({ posts: [], pages: 0 }))))));
		for (const { posts } of all) for (const post of posts) (index[matchName(unescape(post.title.rendered))] ??= []).push(post.id);
		// Kept only when it all came (a part missing would leave films out for a week).
		if (first.pages && Object.keys(index).length > first.pages * 80) saveOrderCache(key, index, Date.now());
		return index;
	})().finally(() => (indexWork = null));
	return indexWork;
}

/** Starts making Film Grab's index in the background (the game's page asks for it). */
export function warmIndex() {
	void filmGrabIndex().catch(() => {});
}

/**
 * A film's frames on Film Grab, in film order: its page found by the name (and the year it gives,
 * a year either way allowed), the full pictures rather than the gallery's small ones. Empty when
 * it has none.
 */
async function filmGrabFrames(title: string, year: number | null, otherTitle?: string): Promise<string[]> {
	const index = await filmGrabIndex();
	const ids = [...new Set([...(index[matchName(title)] ?? []), ...(otherTitle ? (index[matchName(otherTitle)] ?? []) : [])])];
	for (const id of ids) {
		const response = await fetch(`${FILM_GRAB}/${id}?_fields=content`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
		if (!response?.ok) continue;
		const html = ((await response.json()) as { content?: { rendered?: string } }).content?.rendered ?? '';
		const said = Number(/Year:\s*(\d{4})/.exec(html.replace(/<[^>]+>/g, ' '))?.[1]);
		if (year && said && Math.abs(said - year) > 1) continue;
		const frames = [...html.matchAll(/<img[^>]+\bsrc="([^"]+\/photo-gallery\/thumb\/[^"]+)"/g)].map((m) =>
			m[1].replace('/photo-gallery/thumb/', '/photo-gallery/').replace(/ /g, '%20')
		);
		if (frames.length) return [...new Set(frames)];
	}
	return [];
}

/** Six of a film's frames, picked by its number, leaving out title cards and credits at either end. */
function pickFrames(id: number, all: string[]): string[] {
	const trim = all.length >= 16 ? 3 : all.length >= 10 ? 1 : 0;
	const middle = all.slice(trim, all.length - trim);
	if (middle.length < FRAMES) return [];
	return [...middle].sort((a, b) => seed(`${id}|${a}`) - seed(`${id}|${b}`)).slice(0, FRAMES);
}

type Details = {
	id: number;
	title: string;
	release_date?: string;
	poster_path?: string | null;
	original_title?: string;
	belongs_to_collection?: { id: number } | null;
	credits?: { crew?: { job?: string; name?: string }[] };
	keywords?: { keywords?: { name: string }[] };
	release_dates?: { results?: { iso_3166_1: string; release_dates?: { certification?: string }[] }[] };
};

/**
 * Films whose frames could be explicit: rated NC-17 or X in the US, or with TMDB keywords about
 * nudity or sex. Film Grab's frames come from all through a film, and A Clockwork Orange's first
 * frame on the day it was picked was a nude scene (2026-12-03). An R film with a brief scene and
 * no such keyword can still get through; Framed avoids it by picking each frame by hand.
 */
function mayBeExplicit(details: Details): boolean {
	const ratings = (details.release_dates?.results ?? []).flatMap((country) => (country.iso_3166_1 === 'US' ? (country.release_dates ?? []).map((r) => r.certification ?? '') : []));
	if (ratings.some((rating) => rating === 'NC-17' || rating === 'X')) return true;
	return (details.keywords?.keywords ?? []).some((keyword) => /nudity|nude|naked|sex|erotic|porn|rape|orgy|strip(per|tease)|prostitut|incest|brothel/i.test(keyword.name));
}

const working = new Map<number, Promise<Film | null>>();

/** A film with its six frames (kept a month); the same six each time (see pickFrames). */
export function filmOf(id: number): Promise<Film | null> {
	const key = `movie-game-film3|${id}`;
	const kept = getOrderCache(key);
	if (kept && Date.now() - kept.at < 30 * DAY) return Promise.resolve(kept.value as Film);
	const already = working.get(id);
	if (already) return already;
	const work = (async () => {
		// Film Grab's index not to hand (no internet): nothing kept, so it's tried again later.
		if (!Object.keys(await filmGrabIndex()).length) return null;
		const details = await tmdbGet<Details>(`/movie/${id}`, { append_to_response: 'credits,keywords,release_dates' });
		if (!details?.title) return null;
		const year = details.release_date ? Number(details.release_date.slice(0, 4)) || null : null;
		// (A film that may be explicit gets no frames, so it's never played: see mayBeExplicit.)
		const frames = mayBeExplicit(details) ? [] : pickFrames(id, await filmGrabFrames(details.title, year, details.original_title !== details.title ? details.original_title : undefined));
		const film: Film = {
			id: details.id,
			title: details.title,
			year,
			poster: details.poster_path ? POSTER_SIZE + details.poster_path : null,
			director: details.credits?.crew?.find((person) => person.job === 'Director')?.name ?? null,
			collection: details.belongs_to_collection?.id ?? null,
			frames
		};
		saveOrderCache(key, film, Date.now());
		return film;
	})().finally(() => working.delete(id));
	working.set(id, work);
	return work;
}

const playable = (film: Film | null): film is Film => Boolean(film && film.frames.length === FRAMES);

/** The films a level picks from: a page's worth, at random (My movies: all the library's). */
async function candidatesFor(level: Level, pick: (n: number) => number): Promise<number[]> {
	if (level === 'mine') return libraryFilmIds();
	const [first, last] = LEVELS.find((l) => l.value === level)!.pages;
	const page = first + pick(last - first + 1);
	return onFilmGrab(await listPage(page));
}

/** The films of a list that Film Grab has a page for (by name; the year is checked later). */
async function onFilmGrab(films: Listed[]): Promise<number[]> {
	const index = await filmGrabIndex();
	return films.filter((film) => index[matchName(film.title)]).map((film) => film.id);
}

/* ------------------------------------------------------------------ guesses */

export type Try = { id?: number; text: string; verdict: 'wrong' | 'series' | 'skip' };
export type Play = { tries: Try[]; done: boolean; won: boolean };
export type Guess = { id: number; title: string; year: number | null } | null;

/** The frames that may be seen: one more after each try, all once it's over. */
const seenCount = (play: Play) => (play.done ? FRAMES : Math.min(FRAMES, play.tries.length + 1));
/**
 * The page's addresses for them: through Catalog (/api/games/movie/frame), never Film Grab's own,
 * whose file names can say the film ("Captain_Fantastic_009.jpg"), and only those seen so far.
 */
const seenFrames = (round: string, play: Play, filmId: number) =>
	// (The day's addresses carry a mark of the film, which doesn't say which: the same address for
	// another film's frame showed the one the browser had kept.)
	Array.from({ length: seenCount(play) }, (_, n) => `/api/games/movie/frame?round=${encodeURIComponent(round)}&n=${n}${round === 'today' ? `&v=${seed(`${today()}|${filmId}`).toString(36)}` : ''}`);

/** Film Grab's address for a frame the round has shown ("today" for the day's film), or null. */
export async function frameAddress(round: string, n: number): Promise<string | null> {
	if (!Number.isInteger(n) || n < 0 || n >= FRAMES) return null;
	if (round === 'today') {
		const date = today();
		const film = await filmOfTheDay(date);
		if (!film) return null;
		const saved = readJson<{ date: string; film?: number; play: Play } | null>(mine('movieToday'), null);
		const play = saved?.date === date && saved.film === film.id ? saved.play : { tries: [], done: false, won: false };
		return n < seenCount(play) ? (film.frames[n] ?? null) : null;
	}
	const kept = rounds.get(round);
	return kept && n < seenCount(kept.play) ? (kept.film.frames[n] ?? null) : null;
}

/** What the page is told about the film once the round is over. */
export type Answer = { id: number; title: string; year: number | null; poster: string | null; director: string | null };
const answerOf = (film: Film): Answer => ({ id: film.id, title: film.title, year: film.year, poster: film.poster, director: film.director });

async function judge(film: Film, guess: Guess, play: Play) {
	if (play.done || (guess && play.tries.some((t) => t.id === guess.id))) return;
	if (guess && guess.id === film.id) {
		play.done = true;
		play.won = true;
		return;
	}
	let verdict: Try['verdict'] = 'skip';
	if (guess) {
		// Another film of the same series (TMDB's collections): yellow.
		const guessed = film.collection ? await filmOf(guess.id).catch(() => null) : null;
		verdict = guessed?.collection && guessed.collection === film.collection ? 'series' : 'wrong';
	}
	play.tries.push(guess ? { id: guess.id, text: guess.year ? `${guess.title} (${guess.year})` : guess.title, verdict } : { text: 'Skipped', verdict: 'skip' });
	if (play.tries.length >= FRAMES) play.done = true;
}

/** Films for the guess box. */
export async function searchFilms(query: string): Promise<{ id: number; title: string; year: number | null; poster: string | null }[]> {
	const text = query.trim();
	if (text.length < 2) return [];
	const answer = await tmdbGet<{ results?: (Listed & { popularity?: number; vote_count?: number })[] }>('/search/movie', { query: text, include_adult: 'false' });
	return (answer?.results ?? [])
		.filter((film) => film.title)
		// Known films first among ones that match equally well (TMDB's own order is by match).
		.slice(0, 20)
		.sort((a, b) => Number((b.vote_count ?? 0) >= 50) - Number((a.vote_count ?? 0) >= 50))
		.slice(0, 8)
		.map((film) => ({
			id: film.id,
			title: film.title,
			year: film.release_date ? Number(film.release_date.slice(0, 4)) || null : null,
			poster: film.poster_path ? THUMB_SIZE + film.poster_path : null
		}));
}

/* ------------------------------------------------------------------ the day's film */

export type Stats = { played: number; won: number; streak: number; best: number; last: string | null; byFrame: number[] };
const emptyStats = (): Stats => ({ played: 0, won: 0, streak: 0, best: 0, last: null, byFrame: Array(FRAMES).fill(0) });

function readJson<T>(text: string | undefined, fallback: T): T {
	try {
		return text ? (JSON.parse(text) as T) : fallback;
	} catch {
		return fallback;
	}
}

const picking = new Map<string, Promise<Film | null>>();

/** The day's film, picked once and kept; never one of the last 300 days'. */
function filmOfTheDay(date: string): Promise<Film | null> {
	const dayKey = `movie-game-day3|${date}`;
	const kept = getOrderCache(dayKey)?.value as number | undefined;
	if (kept) return filmOf(kept);
	const already = picking.get(dayKey);
	if (already) return already;
	const work = (async () => {
		const recentKey = 'movie-game-recent1';
		const recent = (getOrderCache(recentKey)?.value as number[] | undefined) ?? [];
		// The date picks a page of Easy or Normal, then a film on it; one without six frames is passed over.
		for (let attempt = 0; attempt < 30; attempt++) {
			const n = seed(`${date}|${attempt}`);
			const page = 1 + (n % 40);
			const ids = (await onFilmGrab(await listPage(page))).filter((id) => !recent.includes(id));
			if (!ids.length) continue;
			const film = await filmOf(ids[seed(`${date}|film|${attempt}`) % ids.length]);
			if (!playable(film)) continue;
			saveOrderCache(dayKey, film.id, Date.now());
			saveOrderCache(recentKey, [...recent, film.id].slice(-300), Date.now());
			return film;
		}
		return null;
	})().finally(() => picking.delete(dayKey));
	picking.set(dayKey, work);
	return work;
}

export type Round = {
	/** Endless: the round's token; the day's game has none. */
	token: string | null;
	frames: string[];
	play: Play;
	answer: Answer | null;
	streak: number;
	best: number;
	/** The day's game: its stats, and the time until the next film. */
	stats?: Stats;
	msToNext?: number;
};

export async function todayOf(): Promise<Round | null> {
	const date = today();
	const film = await filmOfTheDay(date);
	if (!film || date !== today()) return date !== today() ? todayOf() : null;
	// (The film too: a day's film picked again, as when frames moved to Film Grab, starts afresh.)
	const saved = readJson<{ date: string; film?: number; play: Play } | null>(mine('movieToday'), null);
	const play = saved?.date === date && saved.film === film.id ? saved.play : { tries: [], done: false, won: false };
	const stats = { ...emptyStats(), ...readJson<Partial<Stats>>(mine('movieStats'), {}), best: bestOf('freeze-day') };
	return { token: null, frames: seenFrames('today', play, film.id), play, answer: play.done ? answerOf(film) : null, streak: stats.streak, best: stats.best, stats, msToNext: msToMidnight() };
}

export async function guessToday(guess: Guess): Promise<Round | null> {
	const date = today();
	const film = await filmOfTheDay(date);
	if (!film || date !== today()) return todayOf();
	// (The film too: a day's film picked again, as when frames moved to Film Grab, starts afresh.)
	const saved = readJson<{ date: string; film?: number; play: Play } | null>(mine('movieToday'), null);
	const play = saved?.date === date && saved.film === film.id ? saved.play : { tries: [], done: false, won: false };
	if (!play.done) {
		await judge(film, guess, play);
		const patch: { movieToday: string; movieStats?: string } = { movieToday: JSON.stringify({ date, film: film.id, play }) };
		if (play.done) {
			const before = { ...emptyStats(), ...readJson<Partial<Stats>>(mine('movieStats'), {}) };
			const streak = play.won ? (before.last === yesterday(date) && before.streak > 0 ? before.streak + 1 : 1) : 0;
			const byFrame = [...before.byFrame];
			if (play.won) byFrame[play.tries.length] = (byFrame[play.tries.length] ?? 0) + 1;
			patch.movieStats = JSON.stringify({ played: before.played + 1, won: before.won + (play.won ? 1 : 0), streak, best: 0, last: date, byFrame });
			noteBest('freeze-day', streak);
		}
		setMine(patch);
	}
	return todayOf();
}

/* ------------------------------------------------------------------ Endless */

type EndlessRound = { level: Level; profile: number; film: Film; play: Play; at: number };
const rounds = new Map<string, EndlessRound>();
const recentByLevel: Partial<Record<Level, number[]>> = {};
/** A film found ahead for each level, so Next doesn't wait on TMDB. */
const ahead: Partial<Record<Level, Promise<Film | null>>> = {};

/** This profile's best Endless streak per level (gameScores.ts, boards "freeze|<level>"). */
const endlessBest = (): Partial<Record<Level, number>> => bestsUnder('freeze|');
const streakKey = (round: EndlessRound) => `${round.profile}|freeze|${round.level}`;

async function findFilm(level: Level): Promise<Film | null> {
	const recent = (recentByLevel[level] ??= []);
	for (let attempt = 0; attempt < 20; attempt++) {
		const ids = (await candidatesFor(level, (n) => Math.floor(Math.random() * n))).filter((id) => !recent.includes(id));
		if (!ids.length) {
			// My movies all played lately: from the start again.
			if (level === 'mine' && recent.length) recent.length = 0;
			continue;
		}
		const film = await filmOf(ids[Math.floor(Math.random() * ids.length)]);
		if (!playable(film)) continue;
		recent.push(film.id);
		while (recent.length > 80) recent.shift();
		return film;
	}
	return null;
}

/** Finds the next film for a level in the background (a film found ahead is used first). */
export function warm(level: Level) {
	ahead[level] ??= findFilm(level).then((film) => {
		if (!film) delete ahead[level];
		return film;
	});
}

function endlessRound(token: string, round: EndlessRound): Round {
	return {
		token,
		frames: seenFrames(token, round.play, round.film.id),
		play: round.play,
		answer: round.play.done ? answerOf(round.film) : null,
		streak: currentStreaks.get(streakKey(round))?.n ?? 0,
		best: endlessBest()[round.level] ?? 0
	};
}

export async function newRound(level: Level): Promise<Round | null> {
	const ready = ahead[level];
	delete ahead[level];
	const film = (await ready) ?? (await findFilm(level));
	warm(level);
	if (!film) return null;
	for (const [old, round] of rounds) if (Date.now() - round.at > 6 * 60 * 60 * 1000) rounds.delete(old);
	const token = randomBytes(9).toString('base64url');
	const round: EndlessRound = { level, profile: currentProfile(), film, play: { tries: [], done: false, won: false }, at: Date.now() };
	rounds.set(token, round);
	return endlessRound(token, round);
}

export async function guessRound(token: string, guess: Guess): Promise<Round | null> {
	const round = rounds.get(token);
	if (!round) return null;
	if (!round.play.done) {
		await judge(round.film, guess, round.play);
		if (round.play.done) {
			const streak = round.play.won ? (currentStreaks.get(streakKey(round))?.n ?? 0) + 1 : 0;
			currentStreaks.set(streakKey(round), { n: streak, mode: 'typed' });
			noteBest(`freeze|${round.level}`, streak);
		}
	}
	return endlessRound(token, round);
}

/** Endless: the best streak per level (for the page's first look). */
export const bestStreaks = endlessBest;

/** A few frames of well-known films (never today's), for the Games page. */
export async function framesForShow(count = 6): Promise<string[]> {
	const todayId = getOrderCache(`movie-game-day3|${today()}`)?.value as number | undefined;
	const pages = await Promise.all([1, 2].map(listPage));
	const ids = (await onFilmGrab(pages.flat())).filter((id) => id !== todayId);
	const picked = ids.sort(() => Math.random() - 0.5).slice(0, count);
	const films = await Promise.all(picked.map((id) => filmOf(id).catch(() => null)));
	return films.filter(playable).map((film) => film.frames[FRAMES - 1]);
}
