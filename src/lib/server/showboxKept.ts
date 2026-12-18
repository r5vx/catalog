/**
 * What a Showbox video needs before its first piece, kept in memory: its playlists (the list of
 * qualities, the picture's, the sound's) and the small opening file each track starts with.
 *
 * Febbox's server takes up to 2.6 s over each playlist on a busy evening, one after the other, so
 * the next episode took 4 s to its first piece with everything else ready (Wonder Man S1E5,
 * 2026-12-14). Asked for once as it's downloaded ahead (downloadAheadAsk.ts), they're here when it
 * starts. They don't change: the same address always gives the same playlist, until the link runs out.
 */

/** A little before the link itself does. */
const BEFORE_END = 5 * 60 * 1000;
/** A link that doesn't say when it runs out. */
const USUAL = 15 * 60 * 1000;
const MOST = 80;
/** The opening file of a track is a few KB; a piece of video is never kept here. */
const OPENING_MOST = 200_000;

/** When a Febbox link runs out (its `t=`, its pieces' `KEY2=`), in ms; null when it doesn't say. */
export function febboxLinkEnds(address: string): number | null {
	try {
		const { searchParams } = new URL(address);
		const seconds = Number(searchParams.get('t') ?? searchParams.get('KEY2'));
		return seconds > 1_600_000_000 && seconds < 5_000_000_000 ? seconds * 1000 : null;
	} catch {
		return null;
	}
}

type Playlist = { text: string; base: string };
const playlists = new Map<string, Playlist & { until: number }>();
const openings = new Map<string, Buffer>();
/** What's being asked for right now, by address: asked again meanwhile, it's the same answer. */
const asking = new Map<string, Promise<Buffer | null>>();

function trim(kept: Map<string, unknown>): void {
	while (kept.size > MOST) kept.delete(kept.keys().next().value!);
}

async function askOnce(key: string, address: string, headers: Record<string, string>): Promise<Buffer | null> {
	const before = asking.get(key);
	if (before) return before;
	const mine = (async () => {
		// (Asked again alongside when nothing has come after 4 s, as every piece is: relayPieces.ts.)
		const { fetchSteadily } = await import('./relayPieces');
		const answer = await fetchSteadily(address, headers);
		if (!answer.response.ok) {
			answer.cancel();
			return null;
		}
		const parts: Uint8Array[] = [];
		for (let r = await answer.read(); !r.done; r = await answer.read()) parts.push(r.value);
		return Buffer.concat(parts);
	})().catch(() => null);
	asking.set(key, mine);
	try {
		return await mine;
	} finally {
		asking.delete(key);
	}
}

/** A whole playlist (a list of qualities, or of a finished video's pieces), and the address it came from. */
export function keepShowboxPlaylist(address: string, text: string, base: string): boolean {
	if (!text.startsWith('#EXTM3U') || (!text.includes('#EXT-X-STREAM-INF') && !text.includes('#EXT-X-ENDLIST'))) return false;
	const ends = febboxLinkEnds(address);
	playlists.delete(address);
	playlists.set(address, { text, base, until: ends ? ends - BEFORE_END : Date.now() + USUAL });
	trim(playlists);
	return true;
}

/** One of Febbox's playlists, from memory when it's been asked for before. Null when it couldn't be had. */
export async function showboxPlaylist(address: string, headers: Record<string, string>): Promise<Playlist | null> {
	const kept = playlists.get(address);
	if (kept && kept.until > Date.now()) return kept;
	playlists.delete(address);
	const text = (await askOnce(address, address, headers))?.toString('utf8') ?? '';
	return keepShowboxPlaylist(address, text, address) ? { text, base: address } : null;
}

/** Whether an address is a track's opening file. */
export const isShowboxOpening = (url: URL) => /_init\.mp4$/i.test(url.pathname);

/** A track's opening file, kept by its path: the rest of its address is signed afresh with every link. */
export async function showboxOpening(url: URL, headers: Record<string, string>): Promise<Buffer | null> {
	const key = url.pathname;
	const kept = openings.get(key);
	if (kept) return kept;
	const bytes = await askOnce(key, url.href, headers);
	if (!bytes?.length || bytes.length > OPENING_MOST) return null;
	openings.set(key, bytes);
	trim(openings);
	return bytes;
}
