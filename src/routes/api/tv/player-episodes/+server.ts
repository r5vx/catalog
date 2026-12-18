import { json } from '@sveltejs/kit';
import { keepPlayerList, keptPlayerList, type PlayerEpisode, type PlayerList } from '$lib/server/tvEpisodes';
import type { RequestHandler } from './$types';

/** A kept list older than this is looked up again in the background. */
const RECHECK = 10 * 60 * 1000;
const rechecking = new Set<string>();
/** How long a kept list of Showbox's wins over another source's (after that, Showbox may really have lost the show). */
const SHOWBOX_LIST_WINS = 14 * 24 * 60 * 60 * 1000;

/**
 * A show's episodes as the player lists them (Showbox's seasons where it splits a show its own
 * way: Bleach is 2 seasons on TMDB, 18 in the player), for the TV's title screen, so picking an
 * episode there opens exactly that one. Uses the player's own lookup, so it's kept for the player
 * too. ?title=&year=
 *
 * The last complete list is kept (in the library), so a show being watched opens with all its
 * seasons straight away; it's looked up again in the background, for new episodes next time.
 *
 * `retryIn` (seconds): the list isn't complete yet — Febbox refused a folder just now, so the
 * answer is another source's numbering or missing seasons — and is worth asking for again then.
 */
export const GET: RequestHandler = async ({ url, fetch }) => {
	const title = url.searchParams.get('title')?.trim();
	if (!title) return json(null);
	const year = url.searchParams.get('year') ?? '';
	const tmdb = Number(url.searchParams.get('tmdb')) || 0;
	const key = `${title.toLowerCase()}|${year}|${tmdb}`;

	const lookUp = async (): Promise<PlayerList | { retryIn: number } | null> => {
		const params = new URLSearchParams({ title, type: 'tv', year, nostream: '1' });
		if (tmdb) params.set('tmdb', String(tmdb));
		const data = await fetch(`/api/watch/resolve?${params}`)
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		const list = playerList(data);
		// Kept only when Showbox answered (never another source's numbering while it was busy).
		// A list that's only short of other sources' extras is kept all the same.
		const showboxAnswered = !data?.showboxBusy && data?.error !== 'busy';
		const fromShowbox = data?.fromShowbox === true;
		// Another source's list standing in for Showbox's (its folder came back empty this time) is
		// never kept, and one for a show Showbox hasn't got never replaces a recent one of Showbox's:
		// Bleach's 18 seasons went back to 2 that way (2026-11-23).
		const standIn = data?.showboxStandIn === true;
		const before = keptPlayerList(title, year);
		const showboxKept = (!tmdb || before?.list.tmdbId === tmdb) && before?.list.fromShowbox === true && Date.now() - before.at < SHOWBOX_LIST_WINS;
		if (list && 'seasons' in list && showboxAnswered && !standIn && (fromShowbox || !showboxKept)) {
			keepPlayerList(title, year, { ...list, retryIn: undefined, fromShowbox });
		}
		return list;
	};

	const kept = keptPlayerList(title, year);
	if (kept && (!tmdb || kept.list.tmdbId === tmdb)) {
		// One not known to be Showbox's (kept before 2026-11-23, or a show only other sources have) is
		// looked up again at once, and the page asks again shortly for the answer: Bleach's TV page
		// kept showing a wrong 2-season list on the first visit after the fix. (So is one from before its
		// specials were put in order: it comes without them.)
		const unsure = kept.list.fromShowbox !== true || !kept.list.arranged;
		const busy = rechecking.has(key);
		if ((unsure || Date.now() - kept.at > RECHECK) && !busy) {
			rechecking.add(key);
			lookUp()
				.catch(() => null)
				.finally(() => rechecking.delete(key));
		}
		return json(unsure && (rechecking.has(key) || busy) ? { ...kept.list, retryIn: 10 } : kept.list);
	}
	return json(await lookUp());
};

/** The player's lookup answer as the TV page wants it. */
function playerList(data: any): PlayerList | { retryIn: number } | null {
	type Listed = Omit<PlayerEpisode, 'available' | 'airDate'> & { available?: boolean; airDate?: string | null; files: unknown[] };
	const listed: Listed[] = data?.episodes?.episodes ?? [];
	// (A stand-in for Showbox's list: asked again in half a minute, for Showbox's own.)
	const retryIn = Number(data?.showboxBusy || (data?.error === 'busy' ? data.retryIn : 0) || (data?.episodes?.partial ? 5 : 0) || (data?.showboxStandIn ? 30 : 0)) || 0;
	if (!listed.length) return retryIn ? { retryIn } : null;
	// Specials (season 0: OVAs, films, extras) too, after the last season: they were only to be had by
	// opening the player and picking its Specials (owner, 2026-11-15).
	const seasons = [...new Set(listed.map((e) => e.season))]
		.filter((n) => n >= 0)
		.sort((a, b) => Number(a === 0) - Number(b === 0) || a - b)
		.map((number) => ({ number, count: listed.filter((e) => e.season === number).length }));
	return {
		title: data.title as string,
		tmdbId: Number(data.tmdbId) || undefined,
		...(retryIn ? { retryIn } : {}),
		arranged: true,
		seasons,
		episodes: listed
			.filter((e) => e.season >= 0)
			.map((e) => ({
				season: e.season,
				episode: e.episode,
				available: e.available !== false && e.files.length > 0,
				airDate: e.airDate ?? null,
				// (Or an episode TMDB has among the specials: Attack on Titan's S4E29.)
				...(e.season === 0 || e.still ? { name: e.name, still: e.still, runtime: e.runtime, film: e.film } : {})
			}))
	};
}
