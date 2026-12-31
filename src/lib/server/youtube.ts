/*
 * YouTube for a Roku and for Catalog's own player (channels' films, episodes and replays), the
 * server's half (the computer's half is electron/youtubeHelper.cjs).
 *
 * - Search: YouTube's own search answers this computer directly (no sign-in, no bot check).
 * - Playing: the desktop app's hidden YouTube window plays the video and keeps every piece in
 *   <library folder>/youtube/<id>/ (index.json lists them); here they become an HLS stream: a main
 *   playlist, one for the picture and one for the sound (fMP4 pieces, their start parts as
 *   EXT-X-MAP). While pieces are still coming the playlists grow (EVENT); once all are kept they're
 *   VOD with an end. Only what's kept from the start without a gap is listed, or (`?from=`) from a
 *   place further in: a jump past what's kept opens the video again from there.
 * Desktop app only: anywhere else there's no hidden window.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readFile, utimes } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { dataDir } from './db';
import { youtubeTranscriptTracks } from './youtubeTranscript';

export const youtubeDir = join(dataDir, 'youtube');
export const inDesktopApp = () => typeof process.send === 'function' && Boolean(process.env.CATALOG_DESKTOP);
export const isVideoId = (id: string) => /^[\w-]{6,20}$/.test(id);

type Piece = [start: number, duration: number, file: string, init: number];
type Track = { mime: string; inits: { file: string; height: number }[]; pieces: Piece[] };
export type YouTubeIndex = {
	id: string;
	duration: number;
	/** Where it really ends, when the sound or the picture stops before the other (0: not known yet). */
	end?: number;
	done: boolean;
	error: string | null;
	height: number;
	video: Track | null;
	audio: Track | null;
	log: string[];
};

export function readIndex(id: string): YouTubeIndex | null {
	const file = join(youtubeDir, id, 'index.json');
	if (!existsSync(file)) return null;
	try {
		return JSON.parse(readFileSync(file, 'utf8')) as YouTubeIndex;
	} catch {
		return null; // being written: asked again in a moment
	}
}

let selectedId = '';
/** Asks the desktop app to keep `id` from `from` seconds on. `resumeOnly`: someone is still watching it. */
export function startCapture(id: string, from = 0, resumeOnly = false) {
	if (!resumeOnly) selectedId = id;
	process.send?.({ type: 'youtube-capture', id, dir: youtubeDir, from, resumeOnly });
}

/** How long a video gets to start: a little more than the desktop app gives it (45 s), so its own reason is told. */
const START_MS = 48_000;

/**
 * Opens a video to be watched from `at` seconds: its stream's address once `seconds` of the picture and the sound are
 * there from that place on, or why not.
 */
export async function openVideo(id: string, { at = 0, seconds = 4 } = {}): Promise<{ url: string; why: string; index?: YouTubeIndex; from: number }> {
	const failed = (why: string) => ({ url: '', why, from: 0 });
	if (!inDesktopApp()) return failed('YouTube playback needs Catalog open on the computer');
	const open = id === selectedId;
	startCapture(id, beginning(at));
	const until = Date.now() + START_MS;
	for (let first = true; Date.now() < until; first = false) {
		// (Another one than the video that's open: what's on disk may be an earlier try, about to be started over.)
		if (!first || !open) await wait(600);
		const index = readIndex(id);
		const from = index ? listedFrom(index, at, seconds) : null;
		if (index && from !== null) return { url: `/api/youtube/hls/${id}/main.m3u8${at ? `?at=${Math.floor(at)}` : ''}`, why: '', index, from };
		if (!first && index?.error) return failed(index.error);
	}
	return failed("YouTube didn't start this video in time.");
}

const markedAt = new Map<string, number>();
/** A piece of a kept video, or null. Its folder's time says when it was last watched (storage.ts tidyVideos). */
export async function keptPiece(id: string, file: string): Promise<Buffer | null> {
	const folder = join(youtubeDir, id);
	if (Date.now() - (markedAt.get(id) ?? 0) > 60_000) {
		markedAt.set(id, Date.now());
		void utimes(folder, new Date(), new Date()).catch(() => {});
	}
	return readFile(join(folder, file)).catch(() => null);
}

type CaptionTrack = { lang: string; cues: { start: number; end: number; text: string }[] };
const captionJobs = new Map<string, Promise<CaptionTrack[] | null>>();
const keepCaptions = (id: string, tracks: CaptionTrack[]) => {
	try {
		const folder = join(youtubeDir, id);
		mkdirSync(folder, { recursive: true });
		const file = join(folder, 'auto-captions.json');
		writeFileSync(file + '.tmp', JSON.stringify({ id, tracks, at: Date.now() }));
		renameSync(file + '.tmp', file);
	} catch {}
};
export async function autoCaptions(id: string): Promise<CaptionTrack[] | null> {
	if (!isVideoId(id)) return null;
	const cached = async (): Promise<CaptionTrack[] | null> => {
		try {
			const data = JSON.parse(await readFile(join(youtubeDir, id, 'auto-captions.json'), 'utf8'));
			if (data.id === id && Array.isArray(data.tracks) && Date.now() - data.at < (data.tracks.length ? 86_400_000 : 30_000)) return data.tracks;
		} catch {}
		return null;
	};
	const hit = await cached();
	if (hit) return hit;
	let job = captionJobs.get(id);
	if (!job) {
		job = (async () => {
			// YouTube's own caption tracks can be read straight from its Android player answer, even
			// for a DRM-protected film: far quicker than waiting for the hidden player to expose them.
			const direct = await youtubeTranscriptTracks(id).catch(() => null);
			if (direct) {
				if (direct.length) keepCaptions(id, direct);
				return direct;
			}
			if (!inDesktopApp() || id !== selectedId) return null;
			process.send?.({type:'youtube-capture', id, dir:youtubeDir, captionsOnly:true});
			const end = Date.now() + (readIndex(id)?.done ? 92_000 : 32_000);
			while (id === selectedId && Date.now() < end) {
				await wait(350);
				const ready = await cached();
				if (ready) return ready;
			}
			return null;
		})().finally(() => captionJobs.delete(id));
		captionJobs.set(id, job);
	}
	return job;
}

/** The pieces kept with no gap, in order: from the start, or from a place further in. */
function stretch(track: Track | null, from: number): Piece[] {
	const out: Piece[] = [];
	let end = from;
	for (const piece of [...(track?.pieces ?? [])].sort((a, b) => a[0] - b[0])) {
		if (from && piece[0] + piece[1] <= from + 0.3) continue;
		if (piece[0] > end + 0.3) break;
		out.push(piece);
		end = Math.max(end, piece[0] + piece[1]);
	}
	return out;
}
const endOf = (pieces: Piece[]) => pieces.reduce((end, [start, length]) => Math.max(end, start + length), 0);
const reachesEnd = (index: YouTubeIndex, at: number) => index.duration > 0 && at >= (index.end || index.duration) - 0.6;

/** Up to where both the picture and the sound are kept, from the start or from a place further in (0: not at all). */
export const keptUntil = (index: YouTubeIndex, from = 0) => Math.min(endOf(stretch(index.video, from)), endOf(stretch(index.audio, from)));

/** A list begins a little before the place it's opened at: going back a few seconds then needs no new opening. */
const beginning = (at: number) => Math.max(0, Math.floor(at) - 12);
/**
 * Where the list begins for watching from `at` on: at the video's start, when all of it up to there is kept too.
 * Null: there aren't `seconds` of it there yet.
 */
export function listedFrom(index: YouTubeIndex, at: number, seconds = 4): number | null {
	const from = beginning(at);
	const kept = keptUntil(index, from);
	if (kept <= from || (kept < at + seconds && !reachesEnd(index, kept))) return null;
	return keptUntil(index) > from ? 0 : from;
}

const fromQuery = (from: number) => (from ? `?from=${from}` : '');
const codecs = (mime: string) => mime.match(/codecs="?([^";]+)"?/)?.[1] ?? '';

/** `from`: where the list begins. `at`: where it's watched from. */
export function mainPlaylist(index: YouTubeIndex, from = 0, at = from): string {
	const video = index.video!;
	const audio = index.audio!;
	const height = index.height || Math.max(0, ...video.inits.map((i) => i.height));
	const width = Math.round((height * 16) / 9);
	return [
		'#EXTM3U',
		'#EXT-X-VERSION:7',
		'#EXT-X-INDEPENDENT-SEGMENTS',
		// (Players start a playlist that's still growing near its end, as a live one, unless told where.)
		`#EXT-X-START:TIME-OFFSET=${at},PRECISE=YES`,
		`#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="sound",NAME="Sound",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8${fromQuery(from)}"`,
		`#EXT-X-STREAM-INF:BANDWIDTH=${height >= 1080 ? 5_000_000 : height >= 720 ? 3_000_000 : 1_500_000},CODECS="${codecs(video.mime)},${codecs(audio.mime)}"${height ? `,RESOLUTION=${width}x${height}` : ''},AUDIO="sound"`,
		`video.m3u8${fromQuery(from)}`,
		''
	].join('\n');
}

/** How long the made-up pieces are that stand for what's before the place a video was opened at. */
const GAP = 5;

export function trackPlaylist(index: YouTubeIndex, kind: 'video' | 'audio', from = 0): string {
	const track = index[kind]!;
	const list = stretch(track, from);
	const longest = Math.ceil(Math.max(GAP, ...list.map((p) => p[1])));
	const whole = reachesEnd(index, endOf(list)) || index.done;
	const out = ['#EXTM3U', '#EXT-X-VERSION:7', `#EXT-X-TARGETDURATION:${longest}`, `#EXT-X-PLAYLIST-TYPE:${whole ? 'VOD' : 'EVENT'}`, '#EXT-X-MEDIA-SEQUENCE:0'];
	const before = from && list.length ? list[0][0] : 0;
	const gaps = Math.ceil(before / GAP);
	for (let i = 0; i < gaps; i++) out.push('#EXT-X-GAP', `#EXTINF:${(before / gaps).toFixed(6)},`, 'gap.m4s');
	let init = -1;
	for (const [, duration, file, pieceInit] of list) {
		if (pieceInit !== init) {
			if (init >= 0) out.push('#EXT-X-DISCONTINUITY');
			out.push(`#EXT-X-MAP:URI="${track.inits[pieceInit].file}"`);
			init = pieceInit;
		}
		out.push(`#EXTINF:${duration.toFixed(3)},`, file);
	}
	if (whole) out.push('#EXT-X-ENDLIST');
	return out.join('\n') + '\n';
}

/* ------------------------------------------------------------ search */

export type YouTubeVideo = { id: string; title: string; channel: string; length: string; views: string; thumb: string };

const WEB = { clientName: 'WEB', clientVersion: '2.20251101.00.00', hl: 'en', gl: 'US' };

function walk(o: unknown, key: string, out: unknown[] = []): unknown[] {
	if (!o || typeof o !== 'object') return out;
	const rec = o as Record<string, unknown>;
	if (rec[key]) out.push(rec[key]);
	for (const k in rec) walk(rec[k], key, out);
	return out;
}

/** The largest picture YouTube lists for a video (720 wide, where its own pages use that). */
function biggestThumb(thumbnail: unknown): string | null {
	const list = (thumbnail as { thumbnails?: { url?: string; width?: number }[] } | undefined)?.thumbnails ?? [];
	let best: { url?: string; width?: number } | null = null;
	for (const t of list) if (t?.url && (t.width ?? 0) >= (best?.width ?? 0)) best = t;
	if (!best?.url) return null;
	return best.url.startsWith('//') ? 'https:' + best.url : best.url;
}

const textOf = (t: unknown): string => {
	const v = t as { simpleText?: string; runs?: { text: string }[] } | undefined;
	return v?.simpleText ?? v?.runs?.map((r) => r.text).join('') ?? '';
};

/** YouTube's own search, videos only (no live streams, no Shorts shelves). */
export async function searchYouTube(query: string): Promise<YouTubeVideo[]> {
	const resp = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' },
		body: JSON.stringify({ context: { client: WEB }, query, params: 'EgIQAQ%3D%3D' }),
		signal: AbortSignal.timeout(10_000)
	});
	if (!resp.ok) return [];
	const found = walk(await resp.json(), 'videoRenderer') as Record<string, unknown>[];
	const seen = new Set<string>();
	const out: YouTubeVideo[] = [];
	for (const v of found) {
		const id = String(v.videoId ?? '');
		const length = textOf(v.lengthText);
		if (!isVideoId(id) || seen.has(id) || !length) continue;
		seen.add(id);
		out.push({
			id,
			title: textOf(v.title),
			channel: textOf(v.ownerText),
			length,
			views: textOf(v.shortViewCountText),
			thumb: biggestThumb(v.thumbnail) ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
		});
	}
	return out;
}
