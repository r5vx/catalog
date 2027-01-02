/**
 * Fetching the next few video pieces before the player asks, for every source the relay passes
 * on (Movy, 7Movies, Aniwave): their servers can be slow per download — Movy always, the others
 * on busy evenings — but fine with several at once. (Showbox's pieces go straight to the player,
 * which fetches ahead itself: src/lib/fetchAhead.ts.)
 *
 * Movy's server (2026-10-17) sends each download at about 2 Mbps — a 1080p piece (5 s, ~1.7 MB)
 * took 5–8 s, so the player, which asks for one piece at a time, kept falling behind. Six at
 * once arrived together in 8.5 s, but a sixth was refused (a 38-byte reply), so: while a piece
 * is fetched, the next three are too (four at once), and they wait here until asked for.
 *
 * The relay notes each playlist's pieces in order (`notePieces`) so the next ones are known.
 */
import { fetchSteadily } from './relayPieces';
import { noteRelayPiece } from './playbackLog';

const KEEP_MS = 3 * 60 * 1000;

/** For each piece: the playlist's pieces and where it is among them. */
const order = new Map<string, { pieces: string[]; at: number }>();
const fetched = new Map<string, { at: number; bytes: Promise<Buffer | null> }>();

/** The playlists noted, oldest first: only the last 20 are kept (Catalog runs for weeks). */
const noted: string[][] = [];

export function notePieces(pieces: string[]): void {
	pieces.forEach((url, at) => order.set(url, { pieces, at }));
	noted.push(pieces);
	while (noted.length > 20) {
		const oldest = noted.shift()!;
		for (const url of oldest) if (order.get(url)?.pieces === oldest) order.delete(url);
	}
}

/** Whether an address is a video piece from a playlist the relay has seen. */
export const isNotedPiece = (url: string) => order.has(url);

/**
 * The Library of Congress's pace: about 10 Mbps in all however many pieces are asked for, 3 s before
 * one starts, and 1 in 25 refused. So only the next piece is fetched ahead, and not until 3 s into
 * this one: its wait is over as this one ends, and it took nothing from it. A refused one is asked
 * for again at once. (Six at once, as for the others, made the first take 37 s instead of 7.)
 */
export const LIBRARY_PACE = { after: 3000, tries: 3 };
type Pace = { after: number; tries: number };

/** A whole piece, or null if the server didn't send one (refused, cut short, or an error page). */
async function fetchPiece(url: string, headers: Record<string, string>, tries = 1): Promise<Buffer | null> {
	const bytes = await fetchOnce(url, headers);
	return bytes || tries < 2 ? bytes : fetchPiece(url, headers, tries - 1);
}

async function fetchOnce(url: string, headers: Record<string, string>): Promise<Buffer | null> {
	const start = Date.now();
	try {
		const answer = await fetchSteadily(url, headers);
		if (!answer.response.ok) {
			answer.cancel();
			return null;
		}
		const parts: Uint8Array[] = [];
		for (let r = await answer.read(); !r.done; r = await answer.read()) parts.push(r.value);
		const bytes = Buffer.concat(parts);
		noteRelayPiece(url, bytes.length, Date.now() - start);
		// A refusal comes back as a tiny reply rather than an error.
		return bytes.length > 1000 ? bytes : null;
	} catch {
		return null;
	}
}

/*
 * A whole piece in parts, several at once, for video servers that answer byte ranges properly
 * (Showbox's). On busy evenings each download from its servers crawls along at about 1 Mbps
 * however fast the line is (South Park on a computer, CSI: NY on a TV, 2026-12-05:
 * 0.6–1.6 Mbps a piece against 1.7–3.4 needed), but several downloads each get that much: six
 * parts of a piece fetched together arrive about six times sooner. Measured off-peak: one piece
 * 48 Mbps in parts against 50–60 whole, so it costs nothing when the server is quick.
 */
const PART_BYTES = 700_000;
/** A piece is split into ~700 KB ranges over up to 20 connections (4K pieces use all 20). */
const PARTS_AT_ONCE = 20;

async function readAll(answer: Awaited<ReturnType<typeof fetchSteadily>>): Promise<Buffer> {
	const parts: Uint8Array[] = [];
	for (let r = await answer.read(); !r.done; r = await answer.read()) parts.push(r.value);
	return Buffer.concat(parts);
}

/** One byte range of a piece, checked to be exactly that range (null otherwise). */
async function range(url: string, headers: Record<string, string>, from: number, to: number): Promise<Buffer | null> {
	try {
		const answer = await fetchSteadily(url, { ...headers, Range: `bytes=${from}-${to}` });
		if (answer.response.status !== 206) {
			answer.cancel();
			return null;
		}
		const bytes = await readAll(answer);
		return bytes.length === to - from + 1 ? bytes : null;
	} catch {
		return null;
	}
}

/** A whole piece, in parts at once; null if the server wouldn't (the caller fetches it whole). */
export async function pieceInParts(url: string, headers: Record<string, string>): Promise<Buffer | null> {
	const start = Date.now();
	try {
		const first = await fetchSteadily(url, { ...headers, Range: `bytes=0-${PART_BYTES - 1}` });
		if (!first.response.ok) {
			first.cancel();
			return null;
		}
		// The whole piece came anyway (a server that ignores ranges): that's the piece.
		if (first.response.status === 200) {
			const whole = await readAll(first);
			noteRelayPiece(url, whole.length, Date.now() - start);
			return whole.length > 1000 ? whole : null;
		}
		const size = first.response.status === 206 ? Number((first.response.headers.get('content-range') ?? '').split('/')[1]) : NaN;
		if (!Number.isFinite(size) || size <= 0) {
			first.cancel();
			return null;
		}
		const firstPart = readAll(first);
		const rest = size - PART_BYTES;
		const ranges: [number, number][] = [];
		if (rest > 0) {
			const count = Math.min(PARTS_AT_ONCE - 1, Math.ceil(rest / PART_BYTES));
			const each = Math.ceil(rest / count);
			for (let at = PART_BYTES; at < size; at += each) ranges.push([at, Math.min(size, at + each) - 1]);
		}
		const pieces = await Promise.all([firstPart, ...ranges.map(([from, to]) => range(url, headers, from, to))]);
		if (pieces[0].length !== Math.min(size, PART_BYTES) || pieces.some((p) => !p)) return null;
		const bytes = Buffer.concat(pieces as Buffer[]);
		noteRelayPiece(url, bytes.length, Date.now() - start);
		return bytes.length === size ? bytes : null;
	} catch {
		return null;
	}
}

function forgetOld() {
	const now = Date.now();
	for (const [url, entry] of fetched) if (now - entry.at > KEEP_MS) fetched.delete(url);
}

/**
 * A piece: the one fetched ahead if there is one, else fetched now — and the next few started.
 * Null when it couldn't be had (the relay then asks the plain way). `pace`: for a server that gives
 * so much in all, the next ones wait a moment, or until this one is in.
 */
export async function pieceAhead(url: string, headers: Record<string, string>, ahead: number, inParts = false, pace?: Pace): Promise<Buffer | null> {
	forgetOld();
	let entry = fetched.get(url);
	if (!entry) {
		// The one asked for now (the video waits on it) in parts, where the server allows it.
		const bytes = inParts ? pieceInParts(url, headers).then((b) => b ?? fetchPiece(url, headers)) : fetchPiece(url, headers, pace?.tries);
		entry = { at: Date.now(), bytes };
		fetched.set(url, entry);
	}
	const place = order.get(url);
	if (place) {
		for (const next of place.pieces.slice(place.at + 1, place.at + 1 + ahead)) {
			if (fetched.has(next)) continue;
			const turn = pace ? Promise.race([entry.bytes, new Promise((r) => setTimeout(r, pace.after))]) : null;
			fetched.set(next, { at: Date.now(), bytes: turn ? turn.then(() => fetchPiece(next, headers, pace?.tries)) : fetchPiece(next, headers) });
		}
	}
	const bytes = await entry.bytes;
	// Handed over once; a failed one is forgotten so it's asked again.
	fetched.delete(url);
	return bytes;
}

/*
 * Showbox pieces handed to a player lately, kept 90 s by their path (Febbox's playlists are signed
 * afresh each time, the paths stay the same). The mini player starts at the spot the big player is
 * at, on the same copy: its first pieces are the ones just handed over, and asking Showbox's server
 * again took a friend's mini player ages on a busy evening, at ~1 Mbps a download (2026-12-06).
 * Twelve at most (about 50 MB of 1080p).
 */
const RECENT_MS = 90_000;
const RECENT_MOST = 12;
const recent = new Map<string, { at: number; bytes: Buffer }>();
const FEBBOX_PIECE_PATH = /\/(video\/\d+\/video_[a-z0-9]+_\d+|hls\/.+\/audio_\d+_\d+)\.m4s$/i;

/** A Showbox piece's key (its path), or '' for anything else. */
export function febboxPieceKey(url: URL): string {
	return FEBBOX_PIECE_PATH.test(url.pathname) ? url.pathname : '';
}

export function recentPiece(key: string): Buffer | null {
	const now = Date.now();
	for (const [k, entry] of recent) if (now - entry.at > RECENT_MS) recent.delete(k);
	return recent.get(key)?.bytes ?? null;
}

export function keepRecentPiece(key: string, bytes: Buffer): void {
	recent.delete(key);
	recent.set(key, { at: Date.now(), bytes });
	while (recent.size > RECENT_MOST) recent.delete(recent.keys().next().value!);
}
