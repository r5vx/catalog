/**
 * Getting a copy onto this computer before it's played (episodeDownloads.ts says why: 7Movies' and
 * Movy's servers are slow over pieces nobody has asked for yet, and the newest episode of a show is
 * exactly that).
 *
 * Asked three ways: the player, for the episode after the one playing; the new-episode check, the
 * moment a new episode can be played (newEpisodes.ts), kept until it's watched; and a title's
 * page or a TV's highlight resting on a show (the resolve's warm-up).
 *
 * Its playlists are asked for the way the player asks (this server's own /api/watch/stream and
 * relay), so the pieces are noted under the same copy name the player will use.
 */
import { downloadAhead, downloadKindOf, stopAhead } from './episodeDownloads';
import { ownFetch } from './ownFetch';
import { whatWillPlay, type SoundWanted } from './playlistChoice';
export { whatWillPlay, type SoundWanted } from './playlistChoice';

/** This server's own address for a playlist, as a path ownFetch can ask for. */
const pathOf = (address: string) => {
	const url = new URL(address, 'http://catalog');
	return url.pathname + url.search;
};

/** Copies never fetched ahead: paid links, torrents, add-ons, and sites that only let their own player watch. */
export const neverAhead = (shareKey: string) => /^(?:debrid|nyaa|allanime|addon|channel|youtube|nfb|arte):/i.test(shareKey);

const copyOf = (address: string) => new URL(address, 'http://catalog').searchParams.get('copy');

async function text(path: string): Promise<string> {
	const answer = await ownFetch(path, { signal: AbortSignal.timeout(120_000) });
	return answer.ok ? answer.text() : '';
}

type How = {
	/** When it may be deleted if nobody has played it (else the usual six hours). */
	keepUntil?: number;
	/** A title preview can be replaced while its playlist is loading. */
	wanted?: () => boolean;
	/** Only this many pieces from its start. */
	most?: number;
	/** A Showbox copy (a Febbox share key and a file number): only the next episode the player asks for, or `start`. */
	showbox?: boolean;
	/** Nothing of the video, only what it needs before its first piece (Showbox's: showboxKept.ts). */
	start?: boolean;
	sound?: SoundWanted;
	/** The tallest picture the player will take (a 4K file playing as 1080p). */
	height?: number;
};

/**
 * Starts downloading a copy (`shareKey` + `fid`, as the player names it): the picture the player
 * picks and its sound track when that's separate. Answers with the copies' names being downloaded,
 * none if it couldn't be started.
 */
export async function downloadCopyAhead(shareKey: string, fid: number, { keepUntil = 0, most = 0, showbox = false, start = false, sound, height, wanted }: How = {}): Promise<string[]> {
	// (Never Showbox's from a page being looked at: that would spend Febbox's allowance on browsing.)
	const kind = downloadKindOf(shareKey);
	const isShowbox = showbox && fid > 0 && !kind;
	if (!shareKey || !fid || neverAhead(shareKey) || (!kind && !isShowbox)) return [];
	const started: string[] = [];
	const take = async (address: string, loaded?: string): Promise<void> => {
		const copy = copyOf(address);
		const list = loaded ?? await text(pathOf(address)).catch(() => '');
		if (!copy || !list.includes('#EXTINF')) return;
		// Its opening file, which the player asks for before anything else.
		const opening = /#EXT-X-MAP:[^\n]*URI="([^"]+)"/.exec(list)?.[1];
		if (isShowbox && opening) await ownFetch(pathOf(opening), { signal: AbortSignal.timeout(60_000) }).then((r) => r.arrayBuffer());
		if (start || (wanted && !wanted())) return;
		downloadAhead(copy, keepUntil, most);
		started.push(copy);
	};
	try {
		const stream = (await (await ownFetch(`/api/watch/stream?share_key=${encodeURIComponent(shareKey)}&fid=${fid}${isShowbox ? '&ahead=1' : ''}`, { signal: AbortSignal.timeout(120_000) })).json()) as { url?: string };
		// (Showbox comes back as Febbox's own address when it's held to 360p: nothing to download then.)
		if (!stream.url || !stream.url.startsWith('/api/watch/relay')) return [];
		const playlist = pathOf(stream.url);
		const list = await text(playlist);
		// A choice of qualities: the one the player picks.
		if (list && !list.includes('#EXTINF')) {
			const picked = whatWillPlay(list, sound, height);
			if (!picked) return [];
			await Promise.all([take(picked.picture), picked.sound ? take(picked.sound) : null]);
		} else await take(playlist, list);
	} catch {
		// Not now: it plays the usual way when it comes.
	}
	return started;
}

/*
 * A show's page opened, or a TV's highlight resting on it: its likely episode is started on, so
 * pressing Play finds the first minutes here already. One title at a time: when another is looked
 * at, the one before stops (unless it's being watched by then, or is a new episode being kept).
 */
let looked: { key: string; copies: Promise<string[]> } | null = null;
/** The first three minutes or so (pieces are about six seconds). */
export const START_PIECES = 30;
/** Looked at for this long first: a highlight passing over a row of shows starts nothing. */
const RESTED_MS = 3000;

export function stopLikelyAhead(): void {
	const before = looked;
	looked = null;
	void before?.copies.then(copies => {
		if (looked?.key !== before.key) copies.forEach(stopAhead);
	}).catch(() => {});
}

export function downloadLikelyAhead(shareKey: string, fid: number, movie = false): void {
	const key = `${shareKey}:${fid}`;
	if (looked?.key === key) return;
	stopLikelyAhead();
	const rested = new Promise<void>((resolve) => setTimeout(resolve, RESTED_MS));
	const mine: { key: string; copies: Promise<string[]> } = {
		key,
		copies: rested.then(async () => {
			if (looked !== mine) return [];
			const copies = await downloadCopyAhead(shareKey, fid, {
				most: START_PIECES, height: movie ? 1080 : undefined, wanted: () => looked === mine
			});
			if (!copies.length && looked === mine) looked = null;
			return copies;
		})
	};
	looked = mine;
}

/** The copies whose playlists were asked for lately (a page opened again doesn't ask again). */
const readied = new Map<number, number>();

/**
 * A Showbox video likely to be played next (its page is open): its link, its playlists and their
 * opening files, so Play goes straight to the first piece. None of the video itself.
 */
export function readyShowboxStart(shareKey: string, fid: number, height?: number): void {
	const now = Date.now();
	if (!shareKey || !(fid > 0) || now - (readied.get(fid) ?? 0) < 30 * 60_000) return;
	readied.set(fid, now);
	if (readied.size > 200) readied.delete(readied.keys().next().value!);
	void downloadCopyAhead(shareKey, fid, { showbox: true, start: true, height });
}
