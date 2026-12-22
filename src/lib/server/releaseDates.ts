/**
 * The day an episode is really out, where TMDB only has the day a channel shows it. Dexter: Resurrection is
 * on Paramount+ on Fridays and on Showtime on Sundays, and TMDB has the Sundays: its newest episode was
 * missing for two days, and every date was two days late (a friend's report, 2026-12-13). Yellowjackets is
 * the same.
 *
 * TVmaze (api.tvmaze.com: free, no key) goes by the first of the two. It's asked by IMDb number, only about
 * shows going on now, and at most twice a day for each.
 */
import { getOrderCache, saveOrderCache } from './db/queries';
import { tmdbGet } from './metadata/tmdb';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const LOOK_AGAIN = 12 * HOUR;
/** Only episodes this close to now are looked up. */
const GOING_ON = 45 * DAY;

/** TVmaze's episodes from the last months on: "2-7" → [its date, its name]. `id`: the show there, null when it hasn't got it. */
type Listed = { id: number | null; episodes: Record<string, [date: string, name: string]> };

/* One question at a time with a breath between (it allows 20 in 10 seconds). */
let line: Promise<unknown> = Promise.resolve();
function ask<T>(path: string): Promise<T | null> {
	const turn = line.then(async () => {
		const answer = await fetch(`https://api.tvmaze.com${path}`, { signal: AbortSignal.timeout(6000), headers: { Accept: 'application/json', 'User-Agent': 'Catalog/4' } });
		if (answer.status === 404) return null;
		if (!answer.ok) throw new Error(`TVmaze ${answer.status}`);
		return (await answer.json()) as T;
	});
	line = turn.catch(() => {}).then(() => new Promise((next) => setTimeout(next, 300)));
	return turn;
}

const asking = new Map<number, Promise<Listed>>();
/** Shows whose TVmaze lookup failed recently: not asked again for ten minutes (a blocked TVmaze must not slow every open). */
const failedAt = new Map<number, number>();
const FAIL_REST = 10 * 60_000;

function lookUp(showId: number, known: Listed | undefined): Promise<Listed> {
	const key = `tvmaze|${showId}`;
	let work = asking.get(showId);
	if (!work) {
		work = (async () => {
			let id = known?.id;
			if (id === undefined) {
				const ids = await tmdbGet<{ imdb_id?: string | null }>(`/tv/${showId}/external_ids`);
				if (!ids) throw new Error('TMDB did not answer');
				id = ids.imdb_id ? ((await ask<{ id: number }>(`/lookup/shows?imdb=${encodeURIComponent(ids.imdb_id)}`))?.id ?? null) : null;
			}
			const listed: Listed = { id, episodes: {} };
			if (id) {
				const from = new Date(Date.now() - 2 * GOING_ON).toISOString().slice(0, 10);
				const all = (await ask<{ season: number; number: number | null; name: string; airdate: string }[]>(`/shows/${id}/episodes`)) ?? [];
				for (const e of all) if (e.number && e.airdate >= from) listed.episodes[`${e.season}-${e.number}`] = [e.airdate, e.name ?? ''];
			}
			saveOrderCache(key, listed, Date.now());
			failedAt.delete(showId);
			return listed;
		})().finally(() => asking.delete(showId));
		asking.set(showId, work);
	}
	return work;
}

/**
 * What TVmaze has of a show, from what's kept — never waits on TVmaze. A missing or old answer is
 * looked up in the background for the next request, so a season list opens as soon as TMDB answers
 * (Dexter: Resurrection used to wait up to 3 s for TVmaze on every cold open).
 */
function listedFor(showId: number): Listed['episodes'] {
	const kept = getOrderCache(`tvmaze|${showId}`);
	const known = kept?.value as Listed | undefined;
	if (!known || Date.now() - kept!.at >= LOOK_AGAIN) {
		const failed = failedAt.get(showId);
		if (!failed || Date.now() - failed >= FAIL_REST) {
			void lookUp(showId, known).catch(() => failedAt.set(showId, Date.now()));
		}
	}
	return known?.episodes ?? {};
}

const near = (date: string | null | undefined) => Boolean(date && Math.abs(Date.now() - Date.parse(date)) < GOING_ON);
const unnamed = (name: string | null | undefined) => !name || /^(?:episode \d+|tba|tbd)$/i.test(name.trim());
const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * TVmaze's date, when it's up to six days before TMDB's. Not more: a week earlier is a list that counts one
 * episode more, and so are two with different names.
 */
function earlier(theirs: Listed['episodes'], season: number, episode: number, date: string, name?: string | null): string {
	const [other, called] = theirs[`${season}-${episode}`] ?? [];
	if (!other || other >= date || Date.parse(date) - Date.parse(other) > 6 * DAY) return date;
	return !unnamed(name) && !unnamed(called) && plain(name!) !== plain(called!) ? date : other;
}

/** A season's episodes, each with the day it's really out. (`season`: TMDB's number.) */
export async function realDates<T extends { episode: number; name?: string; airDate: string | null }>(showId: number, season: number, episodes: T[]): Promise<T[]> {
	if (season < 1 || !episodes.some((e) => near(e.airDate))) return episodes;
	const theirs = listedFor(showId);
	return episodes.map((e) => (near(e.airDate) ? { ...e, airDate: earlier(theirs, season, e.episode, e.airDate!, e.name) } : e));
}

type Airing = { air_date: string | null; season_number: number; episode_number: number; name?: string; still_path?: string | null; overview?: string };

/**
 * A show's last and next episodes, from TMDB's `last_episode_to_air` and `next_episode_to_air`, by the day
 * they're really out: the "next" one may be out already. Doesn't wait for TVmaze (for lists of many shows).
 */
export async function lastAndNext<T extends Airing>(showId: number, last: T | null | undefined, next: T | null | undefined): Promise<{ last: T | null; next: T | null }> {
	const as = (e: T | null | undefined, theirs: Listed['episodes']) => (e?.air_date ? { ...e, air_date: earlier(theirs, e.season_number, e.episode_number, e.air_date, e.name) } : (e ?? null));
	if (!near(last?.air_date) && !near(next?.air_date)) return { last: last ?? null, next: next ?? null };
	const theirs = listedFor(showId);
	const today = new Date().toISOString().slice(0, 10);
	const was = as(last, theirs);
	const coming = as(next, theirs);
	if (!coming?.air_date || coming.air_date > today) return { last: was, next: coming };
	const season = await tmdbGet<{ episodes?: T[] }>(`/tv/${showId}/season/${coming.season_number}`);
	const after = (season?.episodes ?? []).map((e) => as({ ...e, season_number: coming.season_number }, theirs)!).find((e) => e.air_date && e.air_date > today);
	return { last: coming, next: after ?? null };
}
