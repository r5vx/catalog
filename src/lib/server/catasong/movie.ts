/**
 * Guess the Movie: six frames from one film. The first is seen, and each wrong guess or skip
 * shows the next; six tries in all. A guess of another film of the same series shows yellow.
 *
 * Frames are real frames of the film, from Film Grab (film-grab.com: an archive of stills taken
 * from the films themselves, 4,200+ films, 30–80 frames each). Framed uses ShotDeck, a paid
 * archive of the same kind. TMDB's backdrops were used first, but many are posters and publicity
 * art rather than frames (owner, 2026-12-03: "image 3 ... looks like a movie poster"), so a film
 * with no Film Grab page isn't used. A sample of its gallery is ranked from subtler to stronger
 * clues, leaving out the first and last few (title cards and credits).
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
import { filmSearch, revealTitle, type Candidate, type Collection } from './filmSearch';
import { filmCredits, filmHints, type Credits, type FilmCredits } from './filmHints';
import { judgeFilm, type Guess, type Play } from './filmPlay';
import { cycleKey, readCycle, savePick } from './history';
import { frameSignature, rankFrames, sampleFrames } from './frameOrder';
import { capsGallery, capsMatches, capsRequest, isCapsFrame, loadCapsIndex, SCREENCAPS_CREDIT, type Gallery } from './screencaps';

export const FRAMES = 6;
const FILM_GRAB = 'https://film-grab.com/wp-json/wp/v2/posts';
const POSTER_SIZE = 'https://image.tmdb.org/t/p/w342';
const BACKDROP_SIZE = 'https://image.tmdb.org/t/p/w300';
const filmKey = (id: number) => `movie-game-film4|${id}`;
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
async function listPage(page: number): Promise<Listed[] | null> {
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
	if (!answer?.results) return null;
	const films = answer.results.map(({ id, title, release_date, poster_path }) => ({ id, title, release_date, poster_path }));
	saveOrderCache(key, films, Date.now());
	return films;
}

export type Film = {
	id: number;
	title: string;
	year: number | null;
	poster: string | null;
	director: string | null;
	collection: number | null;
	directorIds?: number[];
	studioIds?: number[];
	collectionName?: string | null;
	officialTitle?: string;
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
		if (first.pages && all.every(({ posts }) => posts.length)) saveOrderCache(key, index, Date.now());
		return index;
	})().finally(() => (indexWork = null));
	return indexWork;
}

/** Starts making Film Grab's index in the background (the game's page asks for it). */
export function warmIndex() {
	void filmGrabIndex().catch(() => {});
}

let capsIndexWork: Promise<Gallery[]> | null = null;
let capsRetryAt = 0;

function capsIndex(): Promise<Gallery[]> {
	const key = 'movie-game-screencaps-index1';
	const kept = getOrderCache(key);
	const stale = (kept?.value as Gallery[] | undefined) ?? [];
	if ((kept && Date.now() - kept.at < 7 * DAY) || Date.now() < capsRetryAt) return Promise.resolve(stale);
	capsIndexWork ??= loadCapsIndex().then((entries) => {
		if (entries?.length) {
			saveOrderCache(key, entries, Date.now());
			return entries;
		}
		capsRetryAt = Date.now() + 15 * 60_000;
		return stale;
	}).finally(() => (capsIndexWork = null));
	return capsIndexWork;
}

/**
 * A film's frames on Film Grab, in film order: its page found by the name (and the year it gives,
 * a year either way allowed), the full pictures rather than the gallery's small ones. Empty when
 * it has none.
 */
async function filmGrabFrames(title: string, year: number | null, otherTitle?: string): Promise<string[]> {
	const index = await filmGrabIndex();
	const ids = [...new Set([...(index[matchName(title)] ?? []), ...(otherTitle ? (index[matchName(otherTitle)] ?? []) : [])])];
	let failed = false;
	for (const id of ids) {
		const response = await fetch(`${FILM_GRAB}/${id}?_fields=content`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
		if (!response || (!response.ok && response.status !== 404)) failed = true;
		if (!response?.ok) continue;
		const html = ((await response.json()) as { content?: { rendered?: string } }).content?.rendered ?? '';
		const said = Number(/Year:\s*(\d{4})/.exec(html.replace(/<[^>]+>/g, ' '))?.[1]);
		if (year && said && Math.abs(said - year) > 1) continue;
		const frames = [...html.matchAll(/<img[^>]+\bsrc="([^"]+\/photo-gallery\/thumb\/[^"]+)"/g)].map((m) =>
			m[1].replace('/photo-gallery/thumb/', '/photo-gallery/').replace(/ /g, '%20')
		);
		if (frames.length) return [...new Set(frames)];
	}
	if (failed) throw new Error('Film Grab did not return a gallery');
	return [];
}

/* ------------------------------------------------------------------ frame pictures */

/**
 * A round's six pictures are downloaded on this computer before the round starts, and kept here
 * while it's played, so the page's picture never waits on Film Grab. They used to be asked from
 * Film Grab each time the page showed one (three times a frame: the picture, the blurred
 * background and the next round's look-ahead), with no second try; on a friend's computer most
 * frames came up as a broken picture (2026-12-04).
 */
type Picture = { type: string; bytes: Uint8Array<ArrayBuffer> };
/** The pictures kept, oldest first (60 frames is about 15 MB). */
const pictures = new Map<string, Picture>();
const KEEP_PICTURES = 60;
const askingPictures = new Map<string, Promise<Picture | null>>();

/** One frame from Film Grab: three tries, and only a real picture counts (not an error page). */
async function askPicture(address: string): Promise<Picture | null> {
	for (let attempt = 0; attempt < 3; attempt++) {
		if (attempt) await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
		try {
			const response = await fetch(address, { headers: { Accept: 'image/*' }, signal: AbortSignal.timeout(20_000) });
			const type = response.headers.get('content-type') ?? '';
			if (!response.ok || !type.startsWith('image/')) {
				await response.body?.cancel().catch(() => {});
				continue;
			}
			const bytes = new Uint8Array(await response.arrayBuffer());
			// (A cut-off download is a broken picture too.)
			const length = Number(response.headers.get('content-length'));
			const validCaps = !isCapsFrame(address) || (type.startsWith('image/jpeg') &&
				bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9);
			if (validCaps && bytes.length > 2000 && (!length || bytes.length === length)) return { type, bytes };
		} catch {}
	}
	return null;
}

/** A frame's picture: kept, or downloaded now (null when Film Grab won't give it). */
export function framePicture(address: string): Promise<Picture | null> {
	const kept = pictures.get(address);
	if (kept) {
		// Used again: now the newest.
		pictures.delete(address);
		pictures.set(address, kept);
		return Promise.resolve(kept);
	}
	const already = askingPictures.get(address);
	if (already) return already;
	const work = (isCapsFrame(address) ? capsRequest(() => askPicture(address)) : askPicture(address))
		.then((picture) => {
			if (picture) {
				pictures.set(address, picture);
				for (const old of pictures.keys()) {
					if (pictures.size <= KEEP_PICTURES) break;
					pictures.delete(old);
				}
			}
			return picture;
		})
		.finally(() => askingPictures.delete(address));
	askingPictures.set(address, work);
	return work;
}

/** Downloads all of a film's frames; true when every one came. */
async function framesArrive(film: Film): Promise<boolean> {
	return (await Promise.all(film.frames.map(framePicture))).every(Boolean);
}

async function thumbSignature(address: string) {
	try {
		const response = await fetch(address, { signal: AbortSignal.timeout(3000) });
		if (response.ok && response.headers.get('content-type')?.startsWith('image/jpeg')) return frameSignature(new Uint8Array(await response.arrayBuffer()));
		await response.body?.cancel();
	} catch {}
	return null;
}

async function pickFrames(all: string[], backdrop: string | null) {
	const candidates = sampleFrames(all, FRAMES);
	if (!candidates.length) return { frames: [], complete: true };
	const [signatures, cover] = await Promise.all([
		Promise.all(candidates.map(async (address) => ({
			address,
			signature: await (isCapsFrame(address)
				? capsRequest(() => thumbSignature(address + '&w=320'))
				: thumbSignature(address.replace('/photo-gallery/', '/photo-gallery/thumb/')))
		}))),
		backdrop ? thumbSignature(BACKDROP_SIZE + backdrop) : null
	]);
	return { frames: rankFrames(signatures, cover, FRAMES), complete: signatures.every(({ signature }) => signature !== null) && (!backdrop || cover !== null) };
}

type Details = Credits & {
	id: number;
	adult?: boolean;
	title: string;
	release_date?: string;
	poster_path?: string | null;
	backdrop_path?: string | null;
	original_title?: string;
	belongs_to_collection?: Collection | null;
	alternative_titles?: { titles?: { title: string; iso_3166_1?: string }[] };
	keywords?: { keywords?: { name: string }[] };
	release_dates?: { results?: { iso_3166_1: string; release_dates?: { certification?: string }[] }[] };
};

const creditsKey = (id: number) => `movie-game-credits1|${id}`;
const creditsInFlight = new Map<number, Promise<FilmCredits | null>>();

function cachedCredits(id: number): FilmCredits | null {
	const cached = getOrderCache(creditsKey(id));
	return cached && Date.now() - cached.at < 30 * DAY ? cached.value as FilmCredits : null;
}

function creditsOf(id: number): Promise<FilmCredits | null> {
	const cached = cachedCredits(id);
	if (cached) return Promise.resolve(cached);
	const pending = creditsInFlight.get(id);
	if (pending) return pending;
	const work = tmdbGet<Details>(`/movie/${id}`, { append_to_response: 'credits' }).then((details) => {
		if (!details?.credits) return null;
		const credits = filmCredits(details, details.belongs_to_collection?.id ?? null);
		saveOrderCache(creditsKey(id), credits, Date.now());
		return credits;
	}).finally(() => creditsInFlight.delete(id));
	creditsInFlight.set(id, work);
	return work;
}

const roundCredits = (film: Film): FilmCredits => ({
	collection: film.collection,
	directorIds: film.directorIds ?? [],
	studioIds: film.studioIds ?? []
});

/**
 * Films whose frames could be explicit: rated NC-17 or X in the US, or with TMDB keywords about
 * nudity or sex. Film Grab's frames come from all through a film, and A Clockwork Orange's first
 * frame on the day it was picked was a nude scene (2026-12-03). An R film with a brief scene and
 * no such keyword can still get through; Framed avoids it by picking each frame by hand.
 */
function mayBeExplicit(details: Details): boolean {
	if (details.adult) return true;
	const ratings = (details.release_dates?.results ?? []).flatMap((country) => (country.iso_3166_1 === 'US' ? (country.release_dates ?? []).map((r) => r.certification ?? '') : []));
	if (ratings.some((rating) => rating === 'NC-17' || rating === 'X')) return true;
	return (details.keywords?.keywords ?? []).some((keyword) => /nudity|nude|naked|sex|erotic|porn|rape|orgy|strip(per|tease)|prostitut|incest|brothel/i.test(keyword.name));
}

const working = new Map<number, Promise<Film | null>>();

/** A film with its six frames (kept a month); the same six each time (see pickFrames). */
type OpenGallery = NonNullable<Awaited<ReturnType<typeof capsGallery>>>;

export function filmOf(id: number, gallery?: OpenGallery, expand = false): Promise<Film | null> {
	const key = filmKey(id);
	const extraKey = `movie-game-screencaps-film1|${id}`;
	for (const cacheKey of gallery || expand ? [key, extraKey] : [key]) {
		const kept = getOrderCache(cacheKey);
		if (kept && Date.now() - kept.at < 30 * DAY && playable(kept.value as Film)) return Promise.resolve(kept.value as Film);
	}
	const already = !expand && !gallery ? working.get(id) : null;
	if (already) return already;
	const work = (async () => {
		const details = await tmdbGet<Details>(`/movie/${id}`, { append_to_response: 'credits,keywords,release_dates,alternative_titles' });
		if (!details?.title) return null;
		const credits = filmCredits(details, details.belongs_to_collection?.id ?? null);
		if (details.credits) saveOrderCache(creditsKey(id), credits, Date.now());
		const year = details.release_date ? Number(details.release_date.slice(0, 4)) || null : null;
		const explicit = mayBeExplicit(details);
		const names = [details.title, details.original_title ?? '', ...(details.alternative_titles?.titles ?? []).map(({ title }) => title)].filter(Boolean);
		let unavailable = false;
		let all = explicit ? [] : await filmGrabFrames(details.title, year, details.original_title !== details.title ? details.original_title : undefined).catch(() => {
			unavailable = true;
			return [];
		});
		if (!explicit && all.length < FRAMES && (gallery || expand)) {
			const use = async (opened: OpenGallery | null) => opened && capsMatches(opened, names, year) ? opened.frames() : [];
			all = await use(gallery ?? null);
			if (!gallery && year) {
				const index = await capsIndex();
				if (!index.length) unavailable = true;
				const options = index.filter((entry) => capsMatches({ title: entry.name, year: entry.year }, names, year));
				for (const entry of options.slice(0, 2)) {
					const opened = await capsGallery(entry, true).catch(() => {
						unavailable = true;
						return null;
					});
					all = await use(opened);
					if (all.length >= FRAMES) break;
				}
			}
		}
		if (unavailable && all.length < FRAMES) return null;
		const { frames, complete } = await pickFrames(all, details.backdrop_path ?? null);
		const film: Film = {
			id: details.id,
			title: details.title,
			year,
			poster: details.poster_path ? POSTER_SIZE + details.poster_path : null,
			director: details.credits?.crew?.find((person) => person.job === 'Director')?.name ?? null,
			...credits,
			collectionName: details.belongs_to_collection?.name ?? null,
			officialTitle: revealTitle(details.title, details.belongs_to_collection?.name ?? null, details.alternative_titles?.titles),
			frames
		};
		if (complete && playable(film)) saveOrderCache(isCapsFrame(frames[0]) ? extraKey : key, film, Date.now());
		return film;
	})().finally(() => { if (working.get(id) === work) working.delete(id); });
	if (!expand && !gallery) working.set(id, work);
	return work;
}

const playable = (film: Film | null): film is Film => Boolean(film && film.frames.length === FRAMES);

/** The films of a list that Film Grab has a page for (by name; the year is checked later). */
async function onFilmGrab(films: Listed[]): Promise<number[]> {
	const index = await filmGrabIndex();
	return films.filter((film) => index[matchName(film.title)]).map((film) => film.id);
}

/* ------------------------------------------------------------------ guesses */

export type { Guess } from './filmPlay';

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
export type Answer = { id: number; title: string; year: number | null; poster: string | null; director: string | null; collection?: string | null };
async function answerOf(film: Film): Promise<Answer> {
	let collection = film.collectionName;
	let title = film.officialTitle ?? film.title;
	if (collection === undefined && film.collection) {
		const details = await tmdbGet<Details>(`/movie/${film.id}`, { append_to_response: 'alternative_titles' });
		collection = details?.belongs_to_collection?.name ?? null;
		title = revealTitle(film.title, collection, details?.alternative_titles?.titles);
	}
	return { id: film.id, title, year: film.year, poster: film.poster, director: film.director, collection };
}

async function judge(film: Film, guess: Guess, play: Play) {
	return judgeFilm(film.id, guess, play, FRAMES, async (id) => {
		const guessed = await creditsOf(id);
		const collection = guessed ? guessed.collection : (getOrderCache(filmKey(id))?.value as Film | undefined)?.collection;
		const hints = filmHints(film.directorIds && film.studioIds ? roundCredits(film) : cachedCredits(film.id) ?? roundCredits(film), guessed);
		return { series: Boolean(collection && collection === film.collection), hints };
	});
}

/** Films for the guess box. */
export function searchFilms(query: string) {
	const known = getOrderCache('movie-game-filmgrab-index1')?.value as Record<string, number[]> | undefined;
	return filmSearch(query, async (text) => {
		const answer = await tmdbGet<{ results?: Candidate[] }>('/search/movie', { query: text, include_adult: 'false' });
		return answer ? answer.results ?? [] : null;
	}, {
		lookup: async (text) => {
			const answer = await tmdbGet<{ results?: Collection[] }>('/search/collection', { query: text, include_adult: 'false' });
			return answer ? answer.results ?? [] : null;
		},
		aliases: async (id) => {
			const key = `movie-game-collection-aliases1|${id}`;
			const kept = getOrderCache(key);
			if (kept && Date.now() - kept.at < 7 * DAY) return kept.value as string[];
			const answer = await tmdbGet<{ translations?: { data?: { title?: string; name?: string } }[] }>(`/collection/${id}/translations`);
			const names = (answer?.translations ?? []).flatMap(({ data }) => [data?.title, data?.name]
				.filter((name): name is string => Boolean(name)));
			if (answer) saveOrderCache(key, names, Date.now());
			return names;
		},
		members: async (id) => {
			const key = `movie-game-collection2|${id}`;
			const kept = getOrderCache(key);
			if (kept && Date.now() - kept.at < 7 * DAY) return kept.value as Candidate[];
			const answer = await tmdbGet<{ parts?: (Candidate & { adult?: boolean })[] }>(`/collection/${id}`);
			if (!answer) return null;
			const films = (answer.parts ?? []).filter((part) => !part.adult);
			saveOrderCache(key, films, Date.now());
			return films;
		}
	}, (film) => Boolean(known?.[matchName(film.title)]?.length ||
		(film.original_title && known?.[matchName(film.original_title)]?.length)));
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
	const kept = getOrderCache(dayKey)?.value as Film | number | undefined;
	if (typeof kept === 'object' && kept) return Promise.resolve(kept);
	if (kept) {
		const legacy = getOrderCache(`movie-game-film3|${kept}`)?.value as Film | undefined;
		return (playable(legacy ?? null) ? Promise.resolve(legacy as Film) : filmOf(kept)).then((film) => {
			if (playable(film)) saveOrderCache(dayKey, film, Date.now());
			return film;
		});
	}
	const already = picking.get(dayKey);
	if (already) return already;
	const work = (async () => {
		const recentKey = 'movie-game-recent1';
		const recent = (getOrderCache(recentKey)?.value as number[] | undefined) ?? [];
		// The date picks a page of Easy or Normal, then a film on it; one without six frames is passed over.
		for (let attempt = 0; attempt < 30; attempt++) {
			const n = seed(`${date}|${attempt}`);
			const page = 1 + (n % 40);
			const ids = (await onFilmGrab(await listPage(page) ?? [])).filter((id) => !recent.includes(id));
			if (!ids.length) continue;
			const film = await filmOf(ids[seed(`${date}|film|${attempt}`) % ids.length]);
			if (!playable(film)) continue;
			saveOrderCache(dayKey, film, Date.now());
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
	frameCredit?: string;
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
	if (!film.directorIds || !film.studioIds) void creditsOf(film.id);
	// The day's film is the same on every computer, so it isn't passed over when its pictures are
	// slow; they're downloaded now, ahead of being shown.
	void framesArrive(film);
	// (The film too: a day's film picked again, as when frames moved to Film Grab, starts afresh.)
	const saved = readJson<{ date: string; film?: number; play: Play } | null>(mine('movieToday'), null);
	const play = saved?.date === date && saved.film === film.id ? saved.play : { tries: [], done: false, won: false };
	const stats = { ...emptyStats(), ...readJson<Partial<Stats>>(mine('movieStats'), {}), best: bestOf('freeze-day') };
	return { token: null, frames: seenFrames('today', play, film.id), play, answer: play.done ? await answerOf(film) : null, streak: stats.streak, best: stats.best, stats, msToNext: msToMidnight() };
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
type Pick = { film: Film; reset: boolean };
const searching = { waiting: true } as const;
type Search = Pick | typeof searching | null;
type CandidateGroup = { page: number } | { gallery: Gallery } | { id: number };
type Scan = { groups: Generator<CandidateGroup>; ids: number[]; tried: Set<string>; unavailable: boolean; reset: boolean; lastPick?: Pick };
const scans = new Map<string, Scan>();
const ahead = new Map<string, Promise<Search>>();

/** This profile's best Endless streak per level (gameScores.ts, boards "freeze|<level>"). */
const endlessBest = (): Partial<Record<Level, number>> => bestsUnder('freeze|');
const streakKey = (round: EndlessRound) => `${round.profile}|freeze|${round.level}`;

async function galleryId(gallery: Gallery): Promise<number | null> {
	const key = `movie-game-caps-id1|${gallery.url}`;
	const cached = getOrderCache(key);
	if (cached && Date.now() - cached.at < 30 * DAY) return cached.value as number | null;
	const answer = await tmdbGet<{ results?: Candidate[] }>('/search/movie', {
		query: gallery.name, year: String(gallery.year), include_adult: 'false'
	});
	if (!answer?.results) throw new Error('TMDB gallery lookup failed');
	const id = answer.results
		.filter((film) => capsMatches({ title: gallery.name, year: gallery.year }, [film.title, film.original_title ?? ''], Number(film.release_date?.slice(0, 4))))
		.sort((a, b) => Number(b.release_date?.startsWith(String(gallery.year))) - Number(a.release_date?.startsWith(String(gallery.year))) ||
			(b.vote_count ?? 0) - (a.vote_count ?? 0))[0]?.id ?? null;
	saveOrderCache(key, id, Date.now());
	return id;
}

function shuffle<T>(items: T[]): T[] {
	for (let i = items.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[items[i], items[j]] = [items[j], items[i]];
	}
	return items;
}

async function startScan(level: Level, reset: boolean): Promise<Scan> {
	const [first, last] = LEVELS.find(({ value }) => value === level)!.pages;
	const pages = level === 'mine' ? [] : shuffle(Array.from({ length: last - first + 1 }, (_, i) => first + i));
	const library = level === 'mine' ? shuffle(libraryFilmIds()) : [];
	const galleries = level === 'hard' ? shuffle([...await capsIndex()]) : [];
	const unavailable = level === 'hard' && !galleries.length;
	function* groups(): Generator<CandidateGroup> {
		for (const id of library) yield { id };
		for (let i = 0; i < Math.max(pages.length, galleries.length); i++) {
			if (i < galleries.length) yield { gallery: galleries[i] };
			if (i < pages.length) yield { page: pages[i] };
		}
	}
	return { groups: groups(), ids: [], tried: new Set(), unavailable, reset };
}

async function findFilm(level: Level, key: string): Promise<Search> {
	const cycle = readCycle(key);
	let scan = scans.get(key) ?? await startScan(level, false);
	scans.set(key, scan);
	let seen = new Set(scan.reset ? [] : cycle.seen);
	let missingPictures = 0;
	const started = Date.now();
	for (let attempts = 0; attempts < 20 && Date.now() - started < 5000;) {
		const nextId = scan.ids.pop();
		const next = nextId === undefined ? scan.groups.next() : { done: false as const, value: { id: nextId } as CandidateGroup };
		if (next.done) {
			scans.delete(key);
			if (scan.reset && !scan.unavailable && scan.lastPick) return scan.lastPick;
			if (scan.unavailable || scan.reset || !cycle.seen.length) return null;
			scan = await startScan(level, true);
			scans.set(key, scan);
			seen = new Set();
			continue;
		}
		const candidate = next.value;
		try {
			if ('page' in candidate) {
				attempts++;
				const page = await listPage(candidate.page);
				if (!page) scan.unavailable = true;
				else {
					scan.ids = shuffle((await onFilmGrab(page)).filter((id) => !seen.has(id) && !scan.tried.has(String(id))));
					if (!getOrderCache('movie-game-filmgrab-index1')) scan.unavailable = true;
				}
				continue;
			}
			const gallery = 'gallery' in candidate ? candidate.gallery : undefined;
			if (gallery && !getOrderCache(`movie-game-caps-id1|${gallery.url}`)) attempts++;
			const id = 'id' in candidate ? candidate.id : await galleryId(candidate.gallery);
			if (!id || seen.has(id)) continue;
			const item = gallery ? gallery.url : String(id);
			if (scan.tried.has(item)) continue;
			scan.tried.add(item);
			attempts++;
			const opened = gallery ? await capsGallery(gallery, true) : undefined;
			if (gallery && !opened) continue;
			const film = await filmOf(id, opened ?? undefined, level === 'mine');
			if (!film) scan.unavailable = true;
			if (!playable(film)) continue;
			if (!(await framesArrive(film))) {
				scan.unavailable = true;
				if (++missingPictures >= 3) return searching;
				continue;
			}
			const pick = { film, reset: scan.reset };
			if (scan.reset && film.id === cycle.last) scan.lastPick = pick;
			else return pick;
		} catch {
			scan.unavailable = true;
		}
	}
	return searching;
}

/** Finds the next film for a level in the background (a film found ahead is used first). */
export function warm(level: Level) {
	const key = cycleKey(currentProfile(), 'freeze', level);
	if (ahead.has(key)) return;
	const next = findFilm(level, key).catch(() => null).then((pick) => {
		if ((!pick || 'waiting' in pick) && ahead.get(key) === next) ahead.delete(key);
		return pick;
	});
	ahead.set(key, next);
}

async function endlessRound(token: string, round: EndlessRound): Promise<Round> {
	return {
		token,
		frames: seenFrames(token, round.play, round.film.id),
		frameCredit: isCapsFrame(round.film.frames[0]) ? SCREENCAPS_CREDIT : undefined,
		play: round.play,
		answer: round.play.done ? await answerOf(round.film) : null,
		streak: currentStreaks.get(streakKey(round))?.n ?? 0,
		best: endlessBest()[round.level] ?? 0
	};
}

export async function newRound(level: Level): Promise<Round | typeof searching | null> {
	const profile = currentProfile();
	const key = cycleKey(profile, 'freeze', level);
	warm(level);
	const ready = ahead.get(key);
	const pick = await ready;
	if (!pick || 'waiting' in pick) return pick ?? null;
	if (ahead.get(key) !== ready) return newRound(level);
	const { film, reset } = pick;
	ahead.delete(key);
	savePick(key, readCycle(key), film.id, reset);
	if (reset) scans.delete(key);
	warm(level);
	if (!film.directorIds || !film.studioIds) void creditsOf(film.id);
	for (const [old, round] of rounds) if (Date.now() - round.at > 6 * 60 * 60 * 1000) rounds.delete(old);
	const token = randomBytes(9).toString('base64url');
	const round: EndlessRound = { level, profile, film, play: { tries: [], done: false, won: false }, at: Date.now() };
	rounds.set(token, round);
	return endlessRound(token, round);
}

export async function guessRound(token: string, guess: Guess): Promise<Round | null> {
	const round = rounds.get(token);
	if (!round || round.profile !== currentProfile()) return null;
	if (await judge(round.film, guess, round.play)) {
		const streak = round.play.won ? (currentStreaks.get(streakKey(round))?.n ?? 0) + 1 : 0;
		currentStreaks.set(streakKey(round), { n: streak, mode: 'typed' });
		noteBest(`freeze|${round.level}`, streak);
	}
	return endlessRound(token, round);
}

/** Endless: the best streak per level (for the page's first look). */
export const bestStreaks = endlessBest;

/** A few frames of well-known films (never today's), for the Games page. */
export async function framesForShow(count = 6): Promise<string[]> {
	const todayPick = getOrderCache(`movie-game-day3|${today()}`)?.value as Film | number | undefined;
	const todayId = typeof todayPick === 'number' ? todayPick : todayPick?.id;
	const pages = await Promise.all([1, 2].map(listPage));
	const ids = (await onFilmGrab(pages.flatMap((page) => page ?? []))).filter((id) => id !== todayId);
	const picked = ids.sort(() => Math.random() - 0.5).slice(0, count);
	const films = await Promise.all(picked.map((id) => filmOf(id).catch(() => null)));
	return films.filter(playable).map((film) => film.frames[FRAMES - 1]);
}
