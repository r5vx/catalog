/**
 * The Library of Congress (loc.gov): American films from the 1890s on, scanned from its own prints,
 * most in 1080p. Public, for anyone to watch and download.
 *
 * The films are a list shipped with Catalog (library-of-congress.json), each one matched to its TMDB
 * film and looked over, made by scripts/library-of-congress.mjs: the Library adds films rarely, and
 * the server its lists come from is slow and often down.
 *
 * The videos are on another server (tile.loc.gov), each in two ways, and which is better depends
 * on whether the network it's behind (Cloudflare) has that film at hand (measured 2026-12-12):
 *   - One plain MP4. At hand: starts in 0.1 s and comes at 16 to 95 Mbps. Not at hand: its index is
 *     at the very end, which only comes once the whole file has (29 s for 840 MB, over 90 s for 1.2 GB).
 *   - A playlist of pieces, cut up as they're asked for: 3 s before anything comes, about 10 Mbps
 *     in all however many are asked for, and 1 in 25 fails, whatever the film.
 * So the MP4 plays when its end answers straight away (`locStream`), and the playlist otherwise,
 * through Catalog's relay, which asks again for a refused piece and keeps to the Library's pace
 * (relayReadAhead.ts `LIBRARY_PACE`): six pieces at once made the first one take 37 s instead of 6.
 * And its second rate (4 Mbps): the same 1920 x 1080 picture as the first (6.7 Mbps), here sooner.
 */
import type { FileOption } from '../showbox';
import { keepAtMost } from '../keepAtMost';
import { trustVideoHost } from '../relayHosts';
import listed from './library-of-congress.json';

/** [TMDB id, its video, the scan's height, seconds, its page on loc.gov]. */
type Row = [number, string, number, number, string];
const films = new Map((listed.films as Row[]).map((row) => [row[0], row]));

/** What its servers are asked with. */
export const LOC_HEADERS = { 'User-Agent': 'Catalog/4 (https://github.com/r5vx/catalog)' };

const quality = (height: number) => (height >= 1000 ? '1080p' : height >= 700 ? '720p' : height >= 480 ? '480p' : 'SD');

/** A copy's share key says which film: `loc:<TMDB id>`. */
const rowOf = (shareKey: string) => films.get(Number(/^loc:(\d+)$/.exec(shareKey)?.[1]));
export const parseLocShareKey = (shareKey: string): number | null => rowOf(shareKey)?.[0] ?? null;

/** The Library's copy of a film, by its TMDB id, or none. */
export function locFilm(id: number): FileOption[] {
	const row = films.get(id);
	return row ? [{ fid: -43, quality: quality(row[2]), name: 'Library of Congress', size: '', source: 'Library of Congress', shareKey: `loc:${id}` }] : [];
}

/** MP4s whose end has answered, and the asks still waiting for theirs. */
const atHand = new Map<string, number>();
const asking = new Set<string>();
const HOUR = 60 * 60 * 1000;

/**
 * Whether an MP4 can start at once: its last bytes asked for, waited on for `wait` ms. An ask that
 * takes longer is left to finish, which is what brings the film to hand for the next time.
 */
async function startsAtOnce(mp4: string, wait: number): Promise<boolean> {
	if (Date.now() - (atHand.get(mp4) ?? 0) < HOUR) return true;
	if (asking.has(mp4)) return false;
	asking.add(mp4);
	const ask = fetch(mp4, { headers: { ...LOC_HEADERS, Range: 'bytes=-1024' }, signal: AbortSignal.timeout(5 * 60_000) })
		.then(async (response) => {
			// (The whole film instead of its end, which it sometimes answers with: hung up on.)
			if (response.status !== 206) {
				await response.body?.cancel();
				return false;
			}
			await response.arrayBuffer();
			atHand.set(mp4, Date.now());
			keepAtMost(atHand, 500);
			return true;
		})
		.catch(() => false)
		.finally(() => asking.delete(mp4));
	return Promise.race([ask, new Promise<boolean>((r) => setTimeout(() => r(false), wait))]);
}

/**
 * Its video: the MP4, or the relayed playlist (see the top); '' for a film that's no longer listed.
 * `refresh`: the player is having trouble with what it got, so the playlist.
 */
export async function locStream(shareKey: string, refresh = false): Promise<string> {
	const row = rowOf(shareKey);
	if (!row) return '';
	const mp4 = `https://tile.loc.gov/storage-services/${row[1]}.mp4`;
	if (!refresh && (await startsAtOnce(mp4, 1500))) return mp4;
	const playlist = `https://tile.loc.gov/streaming-services/iiif/${row[1].replace(/\//g, ':')}/full/,720/0/full/default.m3u8`;
	trustVideoHost(playlist, 'loc');
	return `/api/watch/relay?u=${encodeURIComponent(playlist)}`;
}

/** A film's page is open: its MP4 is asked after now, so it's likelier to be at hand when Watch is pressed. */
export const warmLoc = (id: number) => void locStream(`loc:${id}`).catch(() => {});

/** Its page on loc.gov. */
export function locPage(id: number): string | null {
	const row = films.get(id);
	return row?.[4] ? `https://www.loc.gov/item/${row[4]}/` : null;
}

/** Films it has online, for the inventory. */
export const locCatalogCounts = () => ({ movies: listed.online });

/** The TMDB numbers of the ones Catalog has, for the inventory. */
export const locIds = () => [...films.keys()];
