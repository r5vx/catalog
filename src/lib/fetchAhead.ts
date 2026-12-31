import Hls from 'hls.js';
import { RELAY_PIECE_TIMEOUT_MS } from './relayTimeout';
import type { FragmentLoaderConstructor, FragmentLoaderContext, Loader, LoaderCallbacks, LoaderConfiguration, LoaderContext, PlaylistLoaderConstructor } from 'hls.js';

/**
 * The player's video pieces, fetched a couple ahead.
 *
 * hls.js asks for one piece at a time. When a video server is busy (evenings, on several sites
 * at once — Showbox and 7Movies both stopped to load on two connections at 7–8 pm while the
 * house connection was fine), each single download slows down, and one at a time can fall
 * behind the video even though the connection could carry far more. So while the player fetches
 * a piece, the next two are fetched alongside it — three downloads at once — and handed over
 * from memory when it asks for them.
 *
 * The pieces of Catalog's relay are fetched ahead on the computer (relayReadAhead.ts), so on the
 * computer itself they're left alone. A TV gets them over the house's Wi-Fi, though, and that's
 * where one at a time fell behind: one episode had only Movy (about 6 Mbps; 7Movies' HEVC,
 * her usual, is 1.6), the computer had it downloaded minutes ahead, and single pieces reached the
 * TV at 5–11 Mbps, "0 of the last 6 from memory", buffering (2026-10-30). So on any other device
 * they're fetched ahead too.
 *
 * When the connection is shared with something greedy (a Steam download, 2026-10-25: Showbox
 * pieces came at 0.4–1.3 Mbps, the video needs 1.9), each download only gets its share, and more
 * at once get more of it. Measured with ten big downloads running: one piece at a time 6–15
 * Mbps, three 20–57, six 42–57 (195 / 350 Mbps with the line free). So while single pieces come
 * in less than three times as fast as they play, five are fetched ahead instead of two. (Lower
 * quality isn't picked by itself: the owner turned that down.)
 *
 * Every piece's download is also noted (`recentPieces`), for the stats and the stop log.
 *
 * Six downloads at once is all a browser allows from one server that isn't HTTP/2, and Showbox's piece
 * servers aren't. Five whole pieces fetched ahead held five of them for 17 s each while the piece the
 * video needed next had the sixth (2026-12-14). So four at most are whole pieces, which leaves two for
 * the sound and whatever else there is, and none start while a piece needed soon is still coming.
 */
const AHEAD = 2;
const AHEAD_WHEN_SLOW = 3;
/**
 * Pieces fetched ahead through this computer's relay at once, all tracks together. A phone's
 * browser allows six connections to one address and keeps one open for the online news line:
 * six ahead (three picture, three sound) filled the rest, so the piece the video was waiting
 * for queued behind them (Ballerina on a phone, reports #358–#361, 2026-12-28). The computer
 * has the pieces ahead already; two or three coming over the phone's link keep it busy while
 * leaving room for the piece being played, the sound, and the page's own asks.
 */
const RELAY_AHEAD = 3;
/** Single downloads this many times as fast as the video plays, or slower, count as slow. */
const SLOW_SPEED = 3;
const KEEP_MS = 2 * 60 * 1000;
/**
 * A busy server now and then leaves one download hanging while the rest come fast (an SVU
 * piece took 53 s on 2026-10-20, every other under a second). No answer after this long: the
 * same piece is asked for again alongside, and the first answer is used. Not through this
 * computer's relay: the computer fetches and retries the piece itself, so a second ask only
 * takes a second connection on the phone's link and transfers the same piece twice.
 */
const ASK_AGAIN_MS = 4_000;
/** No answer at all after this long, or no new data for HUNG_MS: given up, and the player asks itself. */
const GIVE_UP_MS = 20_000;
const HUNG_MS = 12_000;
/**
 * Through the relay the computer may be downloading a slow piece before it sends any of it
 * (a piece can take 20–47 s there). Wait for the computer's own deadline, not the direct
 * download's 12 s of silence, which threw away pieces the computer was still fetching.
 */
const RELAY_GIVE_UP_MS = Math.max(60_000, RELAY_PIECE_TIMEOUT_MS * 2);
const RELAY_HUNG_MS = Math.max(45_000, RELAY_PIECE_TIMEOUT_MS + 15_000);

export type PieceNote = {
	/** When it finished (ms since the page opened). */
	at: number;
	host: string;
	bytes: number;
	ms: number;
	/** Fetched ahead, so the player had it from memory. */
	ahead: boolean;
	kind: 'video' | 'audio';
	/** Seconds of video in it (0: not known). */
	seconds: number;
};

/** The last pieces downloaded, newest last. */
export const recentPieces: PieceNote[] = [];

/**
 * Told whenever bytes come in (the player's stall watch). Its downloads by hls.js tell it
 * themselves; these didn't, so a slow piece arriving in parts looked like silence, and after 10 s
 * the watch restarted the loading and then the whole video (2026-11-14), throwing the piece away.
 */
let bytesCame: () => void = () => {};

/** Reads a download through, telling `bytesCame` as it goes. */
async function readAll(response: Response, onChunk?: (size: number) => void): Promise<Uint8Array> {
	if (!response.body) return new Uint8Array(await response.arrayBuffer());
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		size += value.byteLength;
		bytesCame();
		onChunk?.(size);
	}
	const all = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		all.set(chunk, at);
		at += chunk.byteLength;
	}
	return all;
}

function note(piece: PieceNote) {
	recentPieces.push(piece);
	if (recentPieces.length > 120) recentPieces.splice(0, recentPieces.length - 120);
}

const hostOf = (url: string) => {
	try {
		return new URL(url, location.href).host;
	} catch {
		return '';
	}
};

/** How a download ahead is going: bytes so far, its size when the server said, when bytes last came. */
type Progress = { got: number; total: number; firstAt: number; lastAt: number };
/** `forNext`: the next episode's first piece (keepNextStart), kept for when it starts. `relayed`: through this computer. `settled`: its download has finished (it no longer holds a connection). */
type Fetched = { at: number; bytes: Promise<ArrayBuffer | null>; kind: PieceNote['kind']; stop: AbortController; progress: Progress; forNext?: boolean; relayed: boolean; settled: boolean };
const fetched = new Map<string, Fetched>();
const NEXT_KEEP_MS = 10 * 60 * 1000;

/*
 * Pieces are kept by address. Febbox's playlists are made afresh each time they're asked for,
 * with new signatures after the "?" (and sometimes another server), so the next episode's first
 * piece fetched ahead would never match the one its player asks for later: its pieces are known
 * by their path alone (/video/<file>/video_1080p_000.m4s, /hls/…/audio_1_0.m4s).
 */
const FEBBOX_PIECE = /\/(video\/\d+\/video_[a-z0-9]+_\d+|hls\/.+\/audio_\d+_\d+)\.m4s$/i;
function keyOf(url: string): string {
	try {
		const parsed = new URL(url, location.href);
		return FEBBOX_PIECE.test(parsed.pathname) ? parsed.pathname : url;
	} catch {
		return url;
	}
}

function drop(key: string, entry: Fetched) {
	entry.stop.abort();
	fetched.delete(key);
}

function forgetOld() {
	const now = Date.now();
	for (const [key, entry] of fetched) if (now - entry.at > (entry.forNext ? NEXT_KEEP_MS : KEEP_MS)) drop(key, entry);
	for (const [key, entry] of fetched) {
		if (fetched.size <= 2 * (AHEAD_WHEN_SLOW + 1) + 2) break;
		if (!entry.forNext) drop(key, entry);
	}
}

/**
 * Stops every download ahead (another episode is starting: the last one's pieces only take its
 * line), except the next episode's first pieces, which are what it starts with.
 */
export function stopFetchingAhead(): void {
	for (const [key, entry] of fetched) if (!entry.forNext) drop(key, entry);
}

/**
 * The next episode's first pieces, fetched while this one ends (WatchPlayer `keepNextStart`), so
 * autoplay into it starts from memory instead of waiting on Febbox's server: its first piece took
 * 3–7 s there on 2026-11-14. About 4 MB, once per episode.
 */
export function fetchNextStart(pieces: { url: string; kind: PieceNote['kind']; seconds: number }[]): void {
	for (const piece of pieces) {
		const key = keyOf(piece.url);
		if (fetched.has(key)) continue;
		const stop = new AbortController();
		const progress: Progress = { got: 0, total: 0, firstAt: 0, lastAt: 0 };
		// (The next episode's pieces are for later: the computer fetches them in its own order.)
		const whole = () => fetchPiece(piece.url, piece.kind, piece.seconds, stop.signal, progress, true, 'later');
		// (A piece of picture in parts: whole, it took 17 s on a busy evening, and Next Episode came first.)
		const relayed = isRelayed(piece.url);
		const inParts = piece.kind === 'video' && piece.seconds > 0 && !relayed && !inTvApp();
		const record: Fetched = { at: Date.now(), bytes: Promise.resolve(null), kind: piece.kind, stop, progress, forNext: true, relayed, settled: false };
		const bytes = inParts ? fetchInParts(piece.url, stop.signal).then((data) => data ?? (stop.signal.aborted ? null : whole())) : whole();
		record.bytes = bytes.then((data) => ((record.settled = true), data));
		fetched.set(key, record);
	}
}

/*
 * The next episode's playlists, read to find those first pieces and handed to its player as they are:
 * three of them one after the other took about 5 s of its start on a busy evening (2026-12-14).
 */
const playlists = new Map<string, { text: string; at: number }>();
export function keepPlaylist(url: string, text: string): void {
	if (!text.startsWith('#EXTM3U')) return;
	playlists.delete(url);
	playlists.set(url, { text, at: Date.now() });
	while (playlists.size > 12) playlists.delete(playlists.keys().next().value!);
}

/** A playlist loader that has the kept ones at hand, and gets the rest the usual way. */
export function keptPlaylistLoader(): PlaylistLoaderConstructor {
	const Plain = Hls.DefaultConfig.loader as unknown as Base;
	return class extends Plain {
		private over = false;
		load(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>) {
			const kept = playlists.get(context.url);
			if (!kept || Date.now() - kept.at > NEXT_KEEP_MS) return super.load(context, config, callbacks);
			const stats = this.stats;
			stats.loading.start = stats.loading.first = stats.loading.end = performance.now();
			stats.loaded = stats.total = kept.text.length;
			this.context = context;
			setTimeout(() => {
				if (!this.over) callbacks.onSuccess({ url: context.url, data: kept.text, code: 200 }, stats, context, null);
			});
		}
		abort() {
			this.over = true;
			super.abort();
		}
		destroy() {
			this.over = true;
			super.destroy();
		}
	} as unknown as PlaylistLoaderConstructor;
}

/**
 * Where a Skip button lands (WatchPlayer `readyLandings`): the picture and the sound there, and the
 * next piece when it lands at the end of one. Kept like the next episode's start, until they're played.
 */
export function fetchLandings(hls: Hls, seconds: number[]): void {
	const tracks = [
		{ kind: 'video' as const, details: hls.levels[hls.currentLevel >= 0 ? hls.currentLevel : hls.loadLevel]?.details },
		{ kind: 'audio' as const, details: hls.audioTracks[hls.audioTrack]?.details }
	];
	for (const at of seconds.slice(0, 2)) {
		for (const { kind, details } of tracks) {
			const n = details?.fragments.findIndex((f) => at >= f.start && at < f.end) ?? -1;
			if (!details || n < 0) continue;
			const pieces = details.fragments.slice(n, details.fragments[n].end - at < 5 ? n + 2 : n + 1);
			fetchNextStart(pieces.filter((f) => f.url && !f.byteRange.length).map((f) => ({ url: f.url, kind, seconds: f.duration })));
		}
	}
}

/** More than half of it here already: cheaper to let it finish than to throw it away. */
const mostlyHere = (p: Progress) => p.total > 0 && p.got >= p.total / 2;
/** About how long the rest of it will take, in ms; Infinity while nothing says. */
function timeLeft(p: Progress): number {
	const going = performance.now() - p.firstAt;
	return p.firstAt && p.total && p.got && going > 50 ? ((p.total - p.got) / p.got) * going : Infinity;
}

/**
 * A download that is going about as fast as the others is left alone: asking for the same piece
 * again only splits the line between two copies of it. Asked again: nothing came for 2 s, or it
 * comes at under a third of the speed the last pieces came at (one stuck on a busy server).
 */
function worthAskingAgain(p: Progress, kind: PieceNote['kind']): boolean {
	const now = performance.now();
	if (!p.firstAt || now - p.lastAt > 2000) return true;
	const rates = recentPieces
		.filter((n) => n.kind === kind && n.ms > 0)
		.slice(-6)
		.map((n) => n.bytes / n.ms)
		.sort((a, b) => a - b);
	if (rates.length < 2) return false;
	const typical = rates[Math.floor(rates.length / 2)];
	return p.got / Math.max(1, now - p.firstAt) < typical / 3;
}

/** How many to fetch ahead: more while the last few pieces of this kind each came in slowly. */
function aheadNow(kind: PieceNote['kind']): number {
	const recent = recentPieces.filter((p) => p.kind === kind && p.seconds > 0).slice(-4);
	if (recent.length < 2) return AHEAD;
	const speeds = recent.map((p) => (p.seconds * 1000) / Math.max(1, p.ms)).sort((a, b) => a - b);
	return speeds[Math.floor(speeds.length / 2)] < SLOW_SPEED ? AHEAD_WHEN_SLOW : AHEAD;
}

/**
 * Pieces straight from a video server go past the browser's cache: it lets one request for an address
 * go at a time, so a second ask, or the next part of a piece, waited until the first was answered.
 * Parts "at once" came a second apart on a busy evening (2026-12-14). Ones through the computer
 * keep it: they may be there already.
 */
const pastCache = (url: string): RequestInit => (url.includes('/api/watch/relay?') ? {} : { cache: 'no-store' });

/**
 * `stop`: aborts it from outside (no longer wanted). `progress` is kept up to date as bytes come.
 * `neededIn` (relayed pieces only): how soon the video reaches it, so the computer fetches it in
 * its own order instead of taking every piece fetched ahead for the one being watched now.
 */
async function fetchPiece(url: string, kind: PieceNote['kind'], seconds: number, stop: AbortSignal, progress: Progress, ahead = true, neededIn?: number | 'later'): Promise<ArrayBuffer | null> {
	const start = performance.now();
	const tries: AbortController[] = [];
	let stopped = false;
	const relayed = isRelayed(url);
	const ask = () => {
		if (stopped) return Promise.reject(new Error('stopped'));
		const controller = new AbortController();
		tries.push(controller);
		const headers = relayed && neededIn !== undefined ? { 'X-Needed-In': typeof neededIn === 'number' ? neededIn.toFixed(1) : neededIn } : undefined;
		return fetch(url, { signal: controller.signal, ...pastCache(url), ...(headers ? { headers } : {}) }).then((response) => ({ response, controller }));
	};
	let again: ReturnType<typeof setTimeout> | undefined;
	let noSecond: (reason: Error) => void = () => {};
	// Stopped (no longer wanted, or given up): every ask ends, and the second one is never sent.
	// (It used to be sent 4 s later all the same: a whole piece nobody wanted, 2026-11-14.)
	const stopAll = () => {
		stopped = true;
		clearTimeout(again);
		noSecond(new Error('stopped'));
		tries.forEach((t) => t.abort());
	};
	stop.addEventListener('abort', stopAll);
	const giveUp = setTimeout(stopAll, relayed ? RELAY_GIVE_UP_MS : GIVE_UP_MS);
	try {
		if (stop.aborted) return null;
		const asks = [ask()];
		if (!relayed) {
			asks.push(new Promise<Awaited<ReturnType<typeof ask>>>((resolve, reject) => {
				noSecond = reject;
				again = setTimeout(() => ask().then(resolve, reject), ASK_AGAIN_MS);
			}));
		}
		const { response, controller } = await (asks.length === 1 ? asks[0] : Promise.any(asks));
		clearTimeout(again);
		clearTimeout(giveUp);
		for (const t of tries) if (t !== controller) t.abort();
		if (!response.ok || !response.body) return null;
		progress.total = Number(response.headers.get('content-length')) || 0;
		progress.firstAt = progress.lastAt = performance.now();

		const reader = response.body.getReader();
		const parts: Uint8Array[] = [];
		let size = 0;
		for (;;) {
			const hung = setTimeout(() => controller.abort(), relayed ? RELAY_HUNG_MS : HUNG_MS);
			let chunk: ReadableStreamReadResult<Uint8Array>;
			try {
				chunk = await reader.read();
			} finally {
				clearTimeout(hung);
			}
			if (chunk.done) break;
			parts.push(chunk.value);
			size += chunk.value.byteLength;
			progress.got = size;
			progress.lastAt = performance.now();
			bytesCame();
		}
		// A refusal can come back as a tiny reply rather than an error. (A track's opening file is that
		// small too: it's the one with no length of its own.)
		if (size < (seconds ? 1000 : 100)) return null;
		progress.total = size;
		const data = new Uint8Array(size);
		let at = 0;
		for (const part of parts) {
			data.set(part, at);
			at += part.byteLength;
		}
		note({ at: performance.now(), host: hostOf(url), bytes: size, ms: performance.now() - start, ahead, kind, seconds });
		return data.buffer;
	} catch {
		return null;
	} finally {
		clearTimeout(again);
		clearTimeout(giveUp);
		stop.removeEventListener('abort', stopAll);
	}
}

/*
 * The piece the video is waiting for, fetched in parts several at once. On a busy evening Showbox's
 * server sends each download at 2.5–5 Mbps whatever else is going (2026-11-14: one piece alone
 * 2.6 Mbps, five at once 2.4–2.5 each), so a 4 MB piece took 6–12 s and the video waited all that
 * time: the first piece of an episode, the next episode, a jump. In six parts of 600 KB the same
 * pieces came in 2.5–2.9 s instead of 5.5–11.9 s, byte for byte the same.
 * A server that doesn't do parts answers the first with the whole piece, which is then used as it
 * is. Anything unclear (a part that fails twice, an end it can't tell) gives null: the usual download.
 */
const PART_BYTES = 600_000;
/** (One of the six downloads a browser allows is left for the sound.) */
const PARTS_AT_ONCE = 5;
/**
 * A piece the video gets to within this many seconds is fetched in parts too, not only one it already
 * stands still for: whole, it takes up to 20 s. Skip Recap landed near the end of a piece, and the
 * video stopped again two seconds later for the next one (Wonder Man S1E5, 2026-12-14).
 */
const SOON_SECONDS = 20;

/**
 * An answer to one or two asks, the second one ASK_AGAIN_MS after the first when nothing has come by
 * then: a busy server leaves one hanging now and then. The other is stopped.
 */
function askTwice(url: string, headers: Record<string, string>, stop: AbortSignal): Promise<Response> {
	return new Promise((resolve, reject) => {
		const asks = new Set<AbortController>();
		let answered = false;
		const ask = () => {
			const controller = new AbortController();
			asks.add(controller);
			fetch(url, { signal: controller.signal, headers, ...pastCache(url) }).then(
				(response) => {
					if (answered) return;
					answered = true;
					clearTimeout(again);
					for (const other of asks) if (other !== controller) other.abort();
					resolve(response);
				},
				(error) => {
					asks.delete(controller);
					if (answered || asks.size) return;
					clearTimeout(again);
					reject(error);
				}
			);
		};
		const again = setTimeout(ask, ASK_AGAIN_MS);
		stop.addEventListener('abort', () => {
			clearTimeout(again);
			asks.forEach((controller) => controller.abort());
		}, { once: true });
		ask();
	});
}

/** `likely`: how big the piece is, near enough (Showbox's playlists say): all its parts are then asked for at once. */
async function fetchInParts(url: string, stop: AbortSignal, likely = 0): Promise<ArrayBuffer | null> {
	const size = Math.max(PART_BYTES, Math.ceil((likely * 1.02) / PARTS_AT_ONCE));
	const parts: Uint8Array[] = [];
	let end = Infinity;
	let next = 1;
	const failed: number[] = [];
	// No part from the first one that failed on: past the end, a part fails at once, and taking
	// the next straight after sent twenty more in a blink.
	let failedFrom = Infinity;
	const controller = new AbortController();
	const giveUp = setTimeout(() => controller.abort(), GIVE_UP_MS);
	const onStop = () => controller.abort();
	stop.addEventListener('abort', onStop);
	/*
	 * Parts asked for past the end (before the end was known) aren't answered at all by Febbox's
	 * server: the whole piece was here in 4.5 s and still waited 9 s more on them (2026-11-14).
	 * So once the end is known, those are stopped.
	 */
	const asking = new Map<number, AbortController>();
	const endAt = (bytes: number) => {
		end = Math.min(end, bytes);
		for (const [i, ask] of asking) if (i * size >= end) ask.abort();
	};
	/** Part `i`: true when it came, false when it failed. */
	const getPart = async (i: number): Promise<boolean> => {
		const from = i * size;
		const ask = new AbortController();
		const onAbort = () => ask.abort();
		controller.signal.addEventListener('abort', onAbort);
		asking.set(i, ask);
		try {
			const response = await askTwice(url, { Range: `bytes=${from}-${from + size - 1}` }, ask.signal);
			if (response.status === 416) {
				endAt(from);
				return true;
			}
			if (response.status !== 206) {
				ask.abort();
				return false;
			}
			const bytes = await readAll(response);
			parts[i] = bytes;
			if (bytes.length < size) endAt(from + bytes.length);
			return true;
		} catch {
			return false;
		} finally {
			asking.delete(i);
			controller.signal.removeEventListener('abort', onAbort);
		}
	};
	const worker = async (until = Infinity) => {
		while (next * size < Math.min(end, until) && next < failedFrom && !controller.signal.aborted) {
			const i = next++;
			if (!(await getPart(i))) {
				failed.push(i);
				failedFrom = Math.min(failedFrom, i);
			}
		}
	};
	try {
		const early = likely > 2 * size ? Array.from({ length: PARTS_AT_ONCE - 1 }, () => worker(likely * 0.99)) : [];
		const first = await askTwice(url, { Range: `bytes=0-${size - 1}` }, controller.signal);
		// No parts here: this answer is the whole piece. Unless it's exactly one part long: then the
		// part came back labelled "200", as an Android app's browser does when the app fetches the
		// request itself (the Fire TV app), and the piece was handed over cut to its first 600 KB:
		// the TV showed a piece's first picture and failed, over and over (2026-11-23).
		if (first.status === 200) {
			const data = await readAll(first);
			return data.length === size ? null : (data.buffer as ArrayBuffer);
		}
		if (first.status !== 206) return null;
		// Its size, where the server lets the page read it (Febbox's doesn't: then the short last part tells).
		const total = Number(/\/(\d+)\s*$/.exec(first.headers.get('content-range') ?? '')?.[1]);
		if (total > 0) end = total;
		const reading = readAll(first).then((data) => {
			parts[0] = data;
			if (data.length < size) endAt(data.length);
		});
		await Promise.all([reading, ...early]);
		// (Its size wasn't known, or it's bigger than it was said to be.)
		if (end === Infinity) await Promise.all(Array.from({ length: PARTS_AT_ONCE - 1 }, () => worker()));
		if (controller.signal.aborted || !Number.isFinite(end)) return null;
		// Parts past the end fail on some servers; only ones before it matter, and get one more try.
		for (const i of failed) if (i * size < end && !(await getPart(i))) return null;
		const count = Math.ceil(end / size);
		const data = new Uint8Array(end);
		for (let i = 0; i < count; i++) {
			const part = parts[i];
			const expected = Math.min(size, end - i * size);
			if (!part || part.length !== expected) return null;
			data.set(part, i * size);
		}
		return data.buffer;
	} catch {
		return null;
	} finally {
		clearTimeout(giveUp);
		stop.removeEventListener('abort', onStop);
		controller.abort();
	}
}

const isRelayed = (url: string) => url.includes('/api/watch/relay?');
/** Inside the Fire TV app (android/), whose own code fetches other sites' video for the page. */
const inTvApp = () => typeof window !== 'undefined' && 'CatalogTV' in window;

/** A piece on Febbox's video servers (Showbox). */
const fromShowbox = (url: string) => /(^|\.)shegu\.net$/i.test(hostOf(url));

/** A whole piece through the computer's relay, which fetches it in parts (null: the usual way then). */
async function fetchViaComputer(url: string, stop: AbortSignal): Promise<ArrayBuffer | null> {
	try {
		const answer = await fetch(`/api/watch/relay?u=${encodeURIComponent(url)}`, { signal: AbortSignal.any([stop, AbortSignal.timeout(2 * GIVE_UP_MS)]) });
		if (!answer.ok) return null;
		const data = await answer.arrayBuffer();
		const expected = Number(answer.headers.get('content-length')) || 0;
		return data.byteLength > 1000 && (!expected || data.byteLength === expected) ? data : null;
	} catch {
		return null;
	}
}
/** The page is open on the computer Catalog runs on (its relay is next door, not over Wi-Fi). */
const onTheComputer = () => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(location.hostname);
const relayRequests = new Map<object, number>();
export const waitingForRelayPiece = () => [...relayRequests.values()].some((since) => performance.now() - since < RELAY_PIECE_TIMEOUT_MS);

type Base = new (config: unknown) => Loader<LoaderContext>;

/**
 * A piece loader for one player (`hls()` gives it the playlists, to know what comes next).
 * `onBytes`: told as bytes come in on its own downloads (see `bytesCame`).
 */
export function fetchAheadLoader(hls: () => Hls | null, onBytes: () => void = () => {}): FragmentLoaderConstructor {
	bytesCame = onBytes;
	const Plain = Hls.DefaultConfig.loader as unknown as Base;

	class FetchAheadLoader extends Plain {
		private relayRequest: object | null = null;

		private clearRelayRequest() {
			if (this.relayRequest) relayRequests.delete(this.relayRequest);
			this.relayRequest = null;
		}

		destroy() {
			this.clearRelayRequest();
			super.destroy();
		}

		private waiting = false;
		/** The download ahead it took over (and its address), until it's handed to the player. */
		private handed: Fetched | null = null;
		private handedUrl = '';

		load(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>) {
			const frag = (context as FragmentLoaderContext).frag;
			const kind: PieceNote['kind'] = frag?.type === 'audio' ? 'audio' : 'video';
			// (hls.js always fills these in, with 0s for a whole piece.)
			const ranged = Boolean(context.rangeEnd);
			if (!frag || ranged) return this.plain(context, config, callbacks, kind);
			// The computer fetches these, and goes by how soon the video gets to each (episodeDownloads.ts).
			if (isRelayed(context.url) && onTheComputer()) {
				return this.plain({ ...context, headers: { ...context.headers, 'X-Needed-In': this.neededIn(frag).toFixed(1) } } as LoaderContext, config, callbacks, kind);
			}

			forgetOld();
			/*
			 * The piece the video is waiting for (a start, a jump, the next episode) is fetched first,
			 * in parts (fetchInParts), and the ones after it only once it's here: all together came to
			 * about 13 Mbps on 2026-11-14 however many there were, so pieces fetched ahead only slowed
			 * the one waited for (Dungeon Meshi S1E24's first: 7.2 s beside four others), and a jump
			 * back waited behind pieces fetched ahead of the old spot.
			 */
			const urgent = this.waitedFor(frag);
			const soon = this.neededIn(frag) < SOON_SECONDS;
			this.dropUnwanted(frag, kind, urgent);
			const fetchAfter = () => this.fetchNext(frag, kind);
			if (!soon) this.fetchNext(frag, kind);
			const key = keyOf(context.url);
			let entry = fetched.get(key);
			// (Never through the relay: it serves parts straight from the site, past its own copy
			// on disk and its mending of 7Movies' frame times.)
			// Nor in the Fire TV app: it fetches other sites' pieces itself (to give Febbox's servers the
			// page they expect), and its browser then cuts each answer to the range asked for and calls
			// it "200 OK" whatever the server said (Chromium's android_stream_reader_url_loader). Every
			// piece waited for arrived as its first 600 KB: since 4.2.1 (14 November) a Fire TV showed
			// one picture, failed and reloaded, over and over, on every Showbox video.
			const inPartsHere = soon && kind === 'video' && typeof frag.sn === 'number' && !isRelayed(context.url) && !inTvApp();
			// Coming whole and not half here yet: in parts is quicker, even starting over. (Not when the
			// rest of it is here in a moment anyway, and the video doesn't stand still for it; nor the
			// ones fetched for when the video gets here, which come in parts already.)
			if (entry && !entry.forNext && inPartsHere && !mostlyHere(entry.progress) && (urgent || timeLeft(entry.progress) > 3000)) {
				drop(key, entry);
				entry = undefined;
			}
			if (!entry && inPartsHere) {
				return this.inParts(context, config, callbacks, fetchAfter);
			}
			// In the Fire TV app, a Showbox piece waited for comes through the computer instead: it
			// fetches the piece in parts on its own connection (the relay, relayReadAhead.ts), where the
			// TV could only take it whole, at about 1 Mbps on a busy evening (a Fire TV, 2026-12-05,
			// with the computer on a cable). Same address as the page, so the app leaves it alone.
			if (!entry && urgent && kind === 'video' && typeof frag.sn === 'number' && inTvApp() && !isRelayed(context.url) && fromShowbox(context.url)) {
				return this.inParts(context, config, callbacks, fetchAfter, fetchViaComputer);
			}
			/*
			 * Any other piece (the sound at a spot jumped back to) is fetched the way the
			 * ones ahead are: asked again alongside after ASK_AGAIN_MS, the first ask kept. The
			 * player's own way gives up on a piece with no answer after 5 s and starts over, and
			 * with Showbox answering everything in 4–15 s (2026-11-14) the sound piece a jump back
			 * needed was cut off and asked again every 5 s, over and over: 13 s and counting. (Only the
			 * ones waited for went this way until 2026-12-14, when Wonder Man S1E4 stopped for 13 s on
			 * one that had been cut off while there was still video to play.)
			 */
			if (!entry && typeof frag.sn === 'number' && (urgent || !isRelayed(context.url))) return this.viaFetch(context, config, callbacks, kind, soon ? fetchAfter : () => {});
			if (!entry) return this.plain(context, config, callbacks, kind, soon ? fetchAfter : undefined);

			// Already on its way (or here): handed over from memory. Handed over, it has none of the
			// player's own time limits, so one arriving in a trickle held the player until it was
			// whole (or HUNG_MS without a byte). Not here ASK_AGAIN_MS after the player asked, and
			// stuck or far slower than the pieces before it: asked for the usual way too, and
			// whichever is whole first is used. (One merely coming at the line's speed is left to
			// finish: a second copy of it only halved the speed of both.)
			fetched.delete(key);
			this.handed = entry;
			this.handedUrl = key;
			this.waiting = true;
			if (isRelayed(context.url)) {
				// The piece being waited for: while its relay download is under way, don't let the stall
				// watch restart the loading and throw it away, and don't ask for a second copy.
				this.clearRelayRequest();
				this.relayRequest = {};
				relayRequests.set(this.relayRequest, performance.now());
			}
			const stats = this.stats;
			stats.loading.start = performance.now();
			let alsoAsked = false;
			const first = <T extends unknown[]>(answer: ((...args: T) => void) | undefined) =>
				(...args: T) => {
					if (!this.waiting) return;
					this.waiting = false;
					answer?.(...args);
				};
			const check = () => {
				if (!this.waiting) return;
				// (In parts, its progress isn't counted: given the time those take.)
				if (isRelayed(context.url) || (entry.forNext ? performance.now() - stats.loading.start < GIVE_UP_MS / 2 : !worthAskingAgain(entry.progress, kind))) {
					slow = setTimeout(check, 1000);
					return;
				}
				alsoAsked = true;
				this.plain(context, config, { ...callbacks, onSuccess: first(callbacks.onSuccess), onError: first(callbacks.onError), onTimeout: first(callbacks.onTimeout) }, kind);
			};
			let slow: ReturnType<typeof setTimeout> | undefined = isRelayed(context.url) ? undefined : setTimeout(check, ASK_AGAIN_MS);
			entry.bytes.then((data) => {
				if (slow !== undefined) clearTimeout(slow);
				if (!this.waiting) return;
				this.clearRelayRequest();
				// Nothing came from memory: the usual way, unless that's already under way.
				if (!data) {
					if (alsoAsked) return;
					this.waiting = false;
					return this.plain(context, config, callbacks, kind, soon ? fetchAfter : undefined);
				}
				this.waiting = false;
				stats.loading.first = stats.loading.end = performance.now();
				stats.loaded = stats.total = data.byteLength;
				this.context = context;
				if (soon) fetchAfter();
				callbacks.onSuccess({ url: context.url, data }, stats, context, null);
			});
		}

		abort() {
			this.clearRelayRequest();
			// A jump elsewhere: the piece it was taking over goes back with the others fetched
			// ahead, still coming. Asked for again (a jump back near it), it carries on from where it
			// was; no longer wanted, dropUnwanted stops it.
			if (this.waiting && this.handed && this.handedUrl && !fetched.has(this.handedUrl)) fetched.set(this.handedUrl, this.handed);
			this.handedUrl = '';
			this.partsStop?.abort();
			this.partsStop = null;
			this.waiting = false;
			this.handed = null;
			super.abort();
		}

		private partsStop: AbortController | null = null;

		/** The piece waited for, through fetchPiece (see where it's called); the usual way if that fails. */
		private viaFetch(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>, kind: PieceNote['kind'], after: () => void) {
			const stop = new AbortController();
			this.partsStop = stop;
			this.waiting = true;
			const stats = this.stats;
			stats.loading.start = performance.now();
			if (isRelayed(context.url)) {
				this.clearRelayRequest();
				this.relayRequest = {};
				relayRequests.set(this.relayRequest, performance.now());
			}
			const seconds = (context as FragmentLoaderContext).frag?.duration ?? 0;
			const progress: Progress = { got: 0, total: 0, firstAt: 0, lastAt: 0 };
			fetchPiece(context.url, kind, seconds, stop.signal, progress, false).then((data) => {
				if (!this.waiting || this.partsStop !== stop) return;
				this.clearRelayRequest();
				this.partsStop = null;
				this.waiting = false;
				if (!data) return this.plain(context, config, callbacks, kind, after);
				stats.loading.first = stats.loading.end = performance.now();
				stats.loaded = stats.total = data.byteLength;
				this.context = context;
				after();
				callbacks.onSuccess({ url: context.url, data }, stats, context, null);
			});
		}

		/** The piece waited for, in parts (fetchInParts); the usual way if that can't be done. */
		private inParts(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>, after: () => void, fetcher = fetchInParts) {
			const stop = new AbortController();
			this.partsStop = stop;
			this.waiting = true;
			const stats = this.stats;
			const start = performance.now();
			stats.loading.start = start;
			const viaRelay = isRelayed(context.url) || fetcher === fetchViaComputer;
			if (viaRelay) {
				this.clearRelayRequest();
				this.relayRequest = {};
				relayRequests.set(this.relayRequest, start);
			}
			const frag = (context as FragmentLoaderContext).frag;
			fetcher(context.url, stop.signal, fromShowbox(context.url) ? ((frag?.bitrate ?? 0) * (frag?.duration ?? 0)) / 8 : 0).then((data) => {
				if (!this.waiting || this.partsStop !== stop) return;
				if (viaRelay) this.clearRelayRequest();
				this.partsStop = null;
				this.waiting = false;
				if (!data) return this.plain(context, config, callbacks, 'video', after);
				const now = performance.now();
				note({ at: now, host: hostOf(context.url), bytes: data.byteLength, ms: now - start, ahead: false, kind: 'video', seconds: (context as FragmentLoaderContext).frag?.duration ?? 0 });
				stats.loading.first = stats.loading.end = now;
				stats.loaded = stats.total = data.byteLength;
				this.context = context;
				after();
				callbacks.onSuccess({ url: context.url, data }, stats, context, null);
			});
		}

		/**
		 * The video can't go on without it: nothing is loaded yet, the video stands at (or within a
		 * second of) this piece, or it's jumping or stopped. (A jump back into a piece already here
		 * still waited for the piece after it: 8 and 14 s while that one came whole, 2026-11-14.)
		 */
		private waitedFor(frag: FragmentLoaderContext['frag']): boolean {
			const media = hls()?.media;
			if (!media) return false;
			return media.buffered.length === 0 || media.seeking || media.readyState < 3 || frag.start <= media.currentTime + 1;
		}

		/** Seconds until the video gets to this piece: 0 when it can't go on without it. */
		private neededIn(frag: FragmentLoaderContext['frag']): number {
			const media = hls()?.media;
			if (!media || this.waitedFor(frag)) return 0;
			return Math.max(0, (frag.start - media.currentTime) / (media.playbackRate || 1));
		}

		/**
		 * Downloads ahead that are no longer next to where the video is (after a jump, another
		 * quality, the episode before) are stopped. With the video waiting, so is every other one
		 * that isn't mostly here yet: the piece waited for gets the line to itself.
		 */
		private dropUnwanted(frag: FragmentLoaderContext['frag'], kind: PieceNote['kind'], urgent: boolean) {
			const player = hls();
			if (!player || typeof frag.sn !== 'number') return;
			const details = kind === 'audio' ? player.audioTracks[frag.level]?.details : player.levels[frag.level]?.details;
			if (!details) return;
			const at = frag.sn - details.startSN;
			const next = new Set(details.fragments.slice(at + 1, at + 1 + AHEAD_WHEN_SLOW).map((f) => keyOf(f.url)));
			const own = keyOf(frag.url);
			for (const [key, entry] of fetched) {
				if (key === own) continue;
				// (The next episode's first pieces wait for it, unless they are relayed and take the
				// connection the current piece is waiting for.)
				if (entry.forNext && !(urgent && entry.relayed && !mostlyHere(entry.progress))) continue;
				if (entry.kind !== kind && !(urgent && !mostlyHere(entry.progress))) continue;
				if (!next.has(key) || (urgent && !mostlyHere(entry.progress))) drop(key, entry);
			}
		}

		/** Asked for the usual way (one at a time), and noted. `after`: once it's here. */
		private plain(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>, kind: PieceNote['kind'], after?: () => void) {
			const start = performance.now();
			this.clearRelayRequest();
			if (isRelayed(context.url)) {
				// Through the relay the computer may take a while to fetch a slow piece before it sends
				// anything: don't give up after the phone's usual 5 s to first byte, nor let the stall
				// watch restart while the relay download is under way.
				this.relayRequest = {};
				relayRequests.set(this.relayRequest, start);
				config = { ...config, loadPolicy: { ...config.loadPolicy, maxTimeToFirstByteMs: RELAY_PIECE_TIMEOUT_MS } };
			}
			// hls.js's loader refuses a second start ("Loader can only be used once") once its start
			// time is set, and it was, by the handover from memory. So a piece fetched ahead that
			// failed threw here, the player's request was never answered, and that track stopped
			// loading until the stall watch restarted it: fast pieces, then "0 s loaded ahead"
			// (Dungeon Meshi E7, 2026-10-23).
			this.stats.loading.start = 0;
			super.load(context, config, {
				...callbacks,
				onProgress: (stats, ctx, data, networkDetails) => {
					// (Bytes coming through hls.js's own loader too: a slow piece still arriving isn't silence.)
					bytesCame();
					callbacks.onProgress?.(stats, ctx, data, networkDetails);
				},
				onSuccess: (response, stats, ctx, details) => {
					this.clearRelayRequest();
					const bytes = response.data instanceof ArrayBuffer ? response.data.byteLength : 0;
					if (bytes && typeof (context as FragmentLoaderContext).frag?.sn === 'number') note({ at: performance.now(), host: hostOf(context.url), bytes, ms: performance.now() - start, ahead: false, kind, seconds: (context as FragmentLoaderContext).frag?.duration ?? 0 });
					after?.();
					callbacks.onSuccess(response, stats, ctx, details);
				},
				onError: (...args) => {
					this.clearRelayRequest();
					callbacks.onError(...args);
				},
				onTimeout: (...args) => {
					this.clearRelayRequest();
					callbacks.onTimeout(...args);
				},
				onAbort: (...args) => {
					this.clearRelayRequest();
					callbacks.onAbort?.(...args);
				}
			});
		}

		/** The next pieces after this one, from the same playlist: started now. */
		private fetchNext(frag: FragmentLoaderContext['frag'], kind: PieceNote['kind']) {
			const player = hls();
			if (!player || typeof frag.sn !== 'number') return;
			const details = kind === 'audio' ? player.audioTracks[frag.level]?.details : player.levels[frag.level]?.details;
			if (!details) return;
			const at = frag.sn - details.startSN;
			const relayedTrack = isRelayed(frag.url);
			let room = Infinity;
			if (relayedTrack) {
				// Ahead downloads still in flight through this computer, picture and sound together.
				const busy = [...fetched.values()].filter((entry) => entry.relayed && !entry.settled).length;
				room = Math.max(0, RELAY_AHEAD - busy);
			}
			// (How far ahead each next piece is from this one. Not `neededIn(next)`: while the video is
			// still starting or reopening its decoder, every piece would look due now, and asking for
			// the pieces ahead would move the computer's download point past the next one.)
			const media = hls()?.media;
			const base = Math.max(media?.currentTime ?? 0, frag.start);
			const rate = media?.playbackRate || 1;
			for (const next of details.fragments.slice(at + 1, at + 1 + aheadNow(kind))) {
				if (!next.url || next.byteRange.length || fetched.has(keyOf(next.url))) continue;
				if (relayedTrack && room <= 0) break;
				// (So near that it's fetched in parts when its turn comes, a moment from now: none after it
				// take the downloads it needs.)
				if (kind === 'video' && !isRelayed(next.url) && !inTvApp() && this.neededIn(next) < SOON_SECONDS) break;
				room--;
				const stop = new AbortController();
				const progress: Progress = { got: 0, total: 0, firstAt: 0, lastAt: 0 };
				const relayed = isRelayed(next.url);
				const record: Fetched = { at: Date.now(), bytes: Promise.resolve(null), kind, stop, progress, relayed, settled: false };
				const aheadOf = Math.max(0, (next.start - base) / rate);
				record.bytes = fetchPiece(next.url, kind, next.duration, stop.signal, progress, true, aheadOf).then((data) => ((record.settled = true), data));
				fetched.set(keyOf(next.url), record);
			}
		}
	}
	return FetchAheadLoader as unknown as FragmentLoaderConstructor;
}
