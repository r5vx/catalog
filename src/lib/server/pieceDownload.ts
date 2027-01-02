import { fetchSteadily } from './relayPieces';
import { noteRelayPiece } from './playbackLog';

/**
 * One video piece on its way to this computer, which can be hurried.
 *
 * Showbox's servers send each download at 2 to 5 Mbps on a busy evening, however many there are, up
 * to about 13 Mbps together (2026-11-14, and again 2026-12-14). A 4 MB piece takes 12 to 20 s over
 * one connection and about 3 s over six. So the piece the video is waiting for comes in parts, all
 * at once. One already under way when the video gets to it keeps what it has, and only the rest
 * of it is shared out (`hurry`).
 *
 * Servers that don't send part of a file (`parts: false`) get one connection and no second try, as before.
 */
export type PieceDownload = {
	/** The whole piece, or null when it couldn't be had or was stopped. */
	bytes: Promise<Buffer | null>;
	/** The video is waiting for it: the rest comes over several connections. */
	hurry: () => void;
	stop: () => void;
	/** How much of it is here, from 0 to 1 (0 until its size is known). */
	share: () => number;
};

type Options = {
	/** Whether the server sends part of a file when asked (`Range`). */
	parts?: boolean;
	/** In parts from the start. */
	hurried?: boolean;
	/** About how big its neighbors are, in bytes: parts are asked for before the server has said its size. */
	likely?: number;
	/** Told after every bit that comes, unless it's hurried: may hold it up (lineRoom.ts). Says for how long it did, in ms. */
	holdUp?: (bytes: number, hurried: () => boolean) => Promise<number>;
};

/**
 * Febbox (Showbox) gives each download ~1 Mbps on a busy evening (2026-12-05/2027-01-01) and
 * about 13 Mbps together, so a 4K piece (9-13 MB, ~9 Mbps needed) can't keep up over 6 connections:
 * more parts (one per ~450 KB, up to 20) are fetched at once. At 700 KB a 9.6 MB piece got only 14
 * connections and fell to ~7 Mbps; ~450 KB gives every 9 MB+ piece the full 20 (measured ~10.6 Mbps
 * over 12 real 4K pieces, enough for the ~9 Mbps level). Other sources' servers don't do parts, so
 * this only applies to Showbox pieces.
 */
const MAX_CONNECTIONS = 20;
const MIN_CONNECTIONS = 6;
const BYTES_PER_CONNECTION = 450_000;
/** Less than this isn't worth another connection. */
const LEAST_PART = 250_000;
const TRIES = 3;
/** A refusal can come back as a tiny reply rather than an error. */
const LEAST_PIECE = 1000;

/** One connection's stretch of the piece: from `from` up to `to` (Infinity: to the end, wherever that is). */
type Stretch = { from: number; to: number; got: number; parts: Uint8Array[]; tries: number; stop: AbortController; done: boolean };

export function downloadPiece(url: string, headers: Record<string, string>, { parts = false, hurried: hurriedFromStart = false, likely = 0, holdUp }: Options = {}): PieceDownload {
	const began = Date.now();
	const connections = likely > 0 ? Math.min(MAX_CONNECTIONS, Math.max(MIN_CONNECTIONS, Math.ceil(likely / BYTES_PER_CONNECTION))) : MAX_CONNECTIONS;
	let heldUp = 0;
	let size = Infinity;
	let hurried = parts && hurriedFromStart;
	let over = false;
	let finish!: (bytes: Buffer | null) => void;
	const bytes = new Promise<Buffer | null>((resolve) => (finish = resolve));
	let stretches: Stretch[] = [];
	/** Where a stretch has got to in the piece. */
	const at = (s: Stretch) => s.from + s.got;

	function end(piece: Buffer | null): void {
		if (over) return;
		over = true;
		for (const s of stretches) if (!s.done) s.stop.abort();
		// (What the server took, not what it was held up here.)
		if (piece) noteRelayPiece(url, piece.length, Date.now() - began - heldUp);
		finish(piece);
	}

	function add(from: number, to: number): void {
		const stretch: Stretch = { from, to, got: 0, parts: [], tries: 0, stop: new AbortController(), done: false };
		stretches.push(stretch);
		void fetchStretch(stretch);
	}

	/** Its size is known: nothing is asked for past the end (Febbox never answers that). */
	function sizeIs(bytes: number): void {
		if (size !== Infinity || !(bytes > 0)) return;
		size = bytes;
		for (const s of stretches) {
			if (s.from >= size) {
				s.done = true;
				s.stop.abort();
			} else if (s.to > size) s.to = size;
		}
		stretches = stretches.filter((s) => s.from < size);
		if (hurried) shareOut();
	}

	/** The longest stretch still to come is shared with the connections there's room for. */
	function shareOut(): void {
		if (over || size === Infinity) return;
		const coming = stretches.filter((s) => !s.done).sort((a, b) => b.to - at(b) - (a.to - at(a)));
		const longest = coming[0];
		if (!longest) return;
		const left = longest.to - at(longest);
		const helpers = Math.min(connections - coming.length, Math.floor(left / LEAST_PART) - 1);
		if (helpers < 1) return;
		const each = Math.ceil(left / (helpers + 1));
		const until = longest.to;
		longest.to = at(longest) + each;
		for (let from = longest.to; from < until; from += each) add(from, Math.min(until, from + each));
	}

	function stretchDone(stretch: Stretch): void {
		stretch.done = true;
		if (over) return;
		if (stretches.some((s) => !s.done)) {
			if (hurried) shareOut();
			return;
		}
		stretches.sort((a, b) => a.from - b.from);
		const whole = stretches.every((s, i) => s.from === (i ? stretches[i - 1].to : 0));
		const piece = Buffer.concat(stretches.flatMap((s) => s.parts));
		end(whole && piece.length === size && size >= LEAST_PIECE ? piece : null);
	}

	async function fetchStretch(stretch: Stretch): Promise<void> {
		while (!over && !stretch.done) {
			const start = at(stretch);
			const askedTo = stretch.to;
			const ranged = start > 0 || askedTo !== Infinity;
			try {
				const answer = await fetchSteadily(url, ranged ? { ...headers, Range: `bytes=${start}-${askedTo === Infinity ? '' : askedTo - 1}` } : headers, stretch.stop.signal);
				const { status, headers: said } = answer.response;
				if (over || stretch.done || (ranged ? status !== 206 : !answer.response.ok)) {
					answer.cancel();
					if (over || stretch.done) return;
					// A link that ran out, or a piece that isn't there: no use asking again.
					if (status === 403 || status === 404 || status === 410) return end(null);
					if (status === 416) sizeIs(Number((said.get('content-range') ?? '').split('/')[1]));
					throw new Error(String(status));
				}
				// (Packed on the way, its length says nothing about the piece.)
				if (!/gzip|br|deflate|zstd/.test(said.get('content-encoding') ?? '')) {
					sizeIs(Number(ranged ? (said.get('content-range') ?? '').split('/')[1] : said.get('content-length')));
				}
				for (let r = await answer.read(); !r.done; r = await answer.read()) {
					if (over || stretch.done) return;
					// (`to` moves closer when the rest is shared out.)
					const bit = r.value.subarray(0, Math.max(0, stretch.to - at(stretch)));
					stretch.parts.push(bit);
					stretch.got += bit.length;
					if (at(stretch) >= stretch.to) break;
					if (holdUp && !hurried) heldUp += await holdUp(bit.length, () => over || hurried);
				}
				if (over || stretch.done) return;
				// The server never said how big it is: this is the end of it.
				if (stretch.to === Infinity) sizeIs(at(stretch));
				if (at(stretch) < stretch.to) throw new Error('cut short');
				// What's left of this answer is somebody else's now; or it's over, and read to its end so
				// the connection can be used again.
				if (stretch.to < Math.min(askedTo, size)) answer.cancel();
				else void answer.read().catch(() => {});
				return stretchDone(stretch);
			} catch {
				if (over || stretch.done) return;
				if (++stretch.tries >= TRIES) return end(null);
				if (!parts) {
					// A whole-piece request failed or stalled: start it again from the beginning.
					stretch.got = 0;
					stretch.parts = [];
				}
				await new Promise((resolve) => setTimeout(resolve, 250 * stretch.tries));
			}
		}
	}

	const count = hurried ? Math.min(connections, Math.max(1, Math.floor(likely / LEAST_PART / 2))) : 1;
	if (count > 1) {
		const each = Math.ceil(likely / count);
		for (let i = 0; i < count; i++) add(i * each, i === count - 1 ? Infinity : (i + 1) * each);
	} else add(0, Infinity);

	return {
		bytes,
		hurry() {
			if (!parts || hurried) return;
			hurried = true;
			shareOut();
		},
		stop: () => end(null),
		share: () => (size === Infinity ? 0 : stretches.reduce((sum, s) => sum + s.got, 0) / size)
	};
}
