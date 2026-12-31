/**
 * Free films on YouTube's own Movies channel that the checked-in inventory hasn't got yet.
 * YouTube adds and removes free-with-ads films without a word, so on-demand title checks and
 * playback ask YouTube's own search and watch pages (no API key), verify the official channel,
 * exact release (name, year, runtime), free badge and playability, and keep the answer 6 hours.
 * The bulk inventory scan still uses the checked-in publisher list: searching every one of its
 * 1.4M films on YouTube would be neither polite nor practical.
 */
import { getOrderCache, saveOrderCache } from '../db/queries';
import { tmdbGet } from '../metadata/tmdb';
import { noteNoAnswer } from '../noAnswer';
import {
	matchYouTubeMovie,
	normalizeMovieName,
	parseYouTubeMovieCards,
	parseYouTubePlayer,
	type YouTubeMovieCard,
	type YouTubeMovieMatch,
	type YouTubeMovieTarget
} from '$lib/youtubeMovieMatch';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const WEB = { clientName: 'WEB', clientVersion: '2.20251101.00.00', hl: 'en', gl: 'US' };
const TTL = 6 * 60 * 60_000;
// v2: entries now carry the DRM flag (old v1 matches wrongly called protected films playable).
const cacheKey = (id: number) => `yt-movie-v2|${id}`;
const jobs = new Map<number, Promise<YouTubeMovieMatch[]>>();

type Film = { id?: number; title?: string; original_title?: string; release_date?: string; runtime?: number };

async function searchCards(query: string): Promise<YouTubeMovieCard[]> {
	const response = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
		body: JSON.stringify({ context: { client: WEB }, query }),
		signal: AbortSignal.timeout(4500)
	});
	if (!response.ok) throw new Error(`YouTube search answered ${response.status}`);
	return parseYouTubeMovieCards(await response.json());
}

async function playerPage(videoId: string): Promise<string> {
	const response = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
		headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' },
		signal: AbortSignal.timeout(5000)
	});
	if (!response.ok) throw new Error(`YouTube watch page answered ${response.status}`);
	return response.text();
}

function matchesName(card: YouTubeMovieCard, names: string[]): boolean {
	const title = normalizeMovieName(card.title);
	return Boolean(title) && names.some((name) => normalizeMovieName(name) === title);
}

async function discover(title: string, year: string, tmdbId: number): Promise<YouTubeMovieMatch[]> {
	const film = await tmdbGet<Film>(`/movie/${tmdbId}`).catch(() => null);
	if (!film || film.id !== tmdbId || !film.runtime || !film.release_date) return [];
	const releaseYear = Number(film.release_date.slice(0, 4));
	if (!releaseYear || (Number(year) && Number(year) !== releaseYear)) return [];
	const names = [...new Set([film.title, title, film.original_title].filter((name): name is string => Boolean(name?.trim())))];
	const target: YouTubeMovieTarget = { names, year: releaseYear, runtimeMinutes: film.runtime };
	const queries = [...new Set([(film.title || title).trim(), title.trim()].filter(Boolean))].slice(0, 2);
	let cards: YouTubeMovieCard[] = [];
	let searchesOk = 0;
	let searchesFailed = 0;
	for (const asked of queries) {
		try {
			const found = await searchCards(`${asked} ${releaseYear}`);
			searchesOk++;
			cards = cards.length ? [...cards, ...found] : found;
			if (found.some((card) => card.free && card.year === releaseYear && matchesName(card, names))) break;
		} catch {
			searchesFailed++;
			noteNoAnswer('YouTube');
		}
	}
	const possible = [...new Map(cards
		.filter((card) => card.free && card.year === releaseYear && matchesName(card, names) && /^YouTube Movies(?: & TV)?$/i.test(card.byline))
		.map((card) => [card.videoId, card])).values()].slice(0, 3);
	if (!possible.length) {
		if (searchesOk && !searchesFailed) saveOrderCache(cacheKey(tmdbId), [], Date.now());
		return [];
	}
	const checked = await Promise.all(possible.map(async (card) => {
		try {
			const player = parseYouTubePlayer(await playerPage(card.videoId));
			if (!player) {
				noteNoAnswer('YouTube');
				return { uncertain: true, match: null };
			}
			return { uncertain: false, match: matchYouTubeMovie(card, player, target) };
		} catch {
			noteNoAnswer('YouTube');
			return { uncertain: true, match: null };
		}
	}));
	const matches: YouTubeMovieMatch[] = [];
	let uncertain = false;
	for (const one of checked) {
		if (one.uncertain) uncertain = true;
		if (one.match) matches.push(one.match);
	}
	if (!uncertain || matches.length) saveOrderCache(cacheKey(tmdbId), matches, Date.now());
	return matches;
}

/** A verified answer already kept for this TMDB film (null when it hasn't been asked yet or is stale). */
export function cachedYouTubeMovies(tmdbId: number): YouTubeMovieMatch[] | null {
	if (!Number.isSafeInteger(tmdbId) || tmdbId < 1) return null;
	const cached = getOrderCache(cacheKey(tmdbId));
	return cached && Date.now() - cached.at < TTL && Array.isArray(cached.value) ? (cached.value as YouTubeMovieMatch[]) : null;
}

/** Free YouTube Movies uploads of a TMDB film, verified by YouTube's own pages (kept 6 hours, also "none"). */
export async function youtubeMovies(title: string, year: string | number, tmdbId: number): Promise<YouTubeMovieMatch[]> {
	if (!Number.isSafeInteger(tmdbId) || tmdbId < 1) return [];
	const cached = cachedYouTubeMovies(tmdbId);
	if (cached) return cached;
	const running = jobs.get(tmdbId);
	if (running) return running;
	const job = discover(title, String(year ?? ''), tmdbId)
		.catch(() => [])
		.finally(() => jobs.delete(tmdbId));
	jobs.set(tmdbId, job);
	return job;
}

/** The same, but a title lookup or playback never waits more than `ms` (the lookup carries on and fills the cache). */
export async function youtubeMoviesSoon(title: string, year: string | number, tmdbId: number, ms = 3000): Promise<YouTubeMovieMatch[]> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			youtubeMovies(title, year, tmdbId).catch(() => []),
			new Promise<YouTubeMovieMatch[]>((resolve) => {
				timer = setTimeout(() => resolve([]), ms);
				timer.unref?.();
			})
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}
