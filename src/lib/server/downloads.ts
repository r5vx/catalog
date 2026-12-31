/**
 * Downloads: a film, an episode or a replay kept on this computer, to watch with no internet, or
 * to save onto a phone (an iPhone's Files app plays it) for somewhere with no Wi-Fi.
 *
 * The player says what to download: a copy from another source than Showbox (its share key and
 * file number), or a replay and its version; the quality (720p and up as offered); the sound
 * track; and the subtitles showing (already timed to the video). Showbox's copies never are:
 * they'd use up Febbox's daily allowance (the API refuses them). The computer then:
 *   1. asks for the copy's playlist as the player would (streamLink.ts, replays' own answer);
 *   2. downloads the pieces of the quality picked and of its sound track, four at a time, into
 *      downloads/<id>/ — asking for a fresh link when one runs out (Showbox's last a few hours);
 *   3. makes them into one ordinary MP4 (mp4Flatten.ts; TS pieces through mux.js first) and
 *      deletes the pieces.
 * One download at a time, in the order asked; one left unfinished carries on when Catalog
 * starts again, from the pieces it has. One the connection dropped on tries again by itself, a few times
 * (AGAIN_AFTER), and the next in line goes meanwhile. Tested by scripts/dev/downloads-test.mjs.
 */
import { createDecipheriv } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, statfsSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error mux.js has no types of its own.
import muxjs from 'mux.js';
import { dataDir } from './db';
import { addDownload, deleteDownloadRow, findDownload, getDownload, listDownloads, updateDownload, type DownloadRow } from './db/queries';
import { reportProblem } from './online';
import { streamLink } from './streamLink';
import { findReplay, replayAnswer } from './replayAnswer';
import { languageNameOf } from '$lib/i18n/languages';
import { fetchCaptions, type CaptionsAsk } from './downloadCaptions';
import { ownFetch } from './ownFetch';
import { flattenToMp4, type Series } from './mp4Flatten';
import { isWebPage, openingLength, readOpening } from './readOpening';

export const DOWNLOADS_DIR = join(dataDir, 'downloads');
const AT_ONCE = 4;
/** Never fill the disk past this much free. */
const MIN_FREE = 5 * 1024 ** 3;
/** Febbox's video servers only answer its own player. */
const FEBBOX_HEADERS = { Referer: 'https://www.febcloud.com/', Origin: 'https://www.febcloud.com' };

export type DownloadAsk = {
	kind: DownloadRow['kind'];
	title: string;
	year: string;
	season: number;
	episode: number;
	episodeName: string | null;
	poster: string | null;
	source: string;
	shareKey: string | null;
	fid: number | null;
	replayId: string | null;
	replayVersion: number | null;
	/** The picture's height wanted (0: the best there is). */
	height: number;
	/** The sound track: its language and name, "ja|Japanese", or only the language, "Japanese|" ('' for the default). */
	audio: string;
	/** The subtitles showing, as SRT, timed to the video. */
	subtitles: string | null;
	/** From a title's page (titleDownloads.ts): captions fetched when its turn comes. */
	captions?: CaptionsAsk | null;
	/** Its size, as the player worked it out (bytes; 0 if not known). */
	estimate: number;
};

export const folderOf = (id: number) => join(DOWNLOADS_DIR, String(id));
export const fileOf = (id: number) => join(folderOf(id), 'video.mp4');
export const subtitlesOf = (id: number) => join(folderOf(id), 'subtitles.srt');

/** Starts a download (or answers the one already there for the same thing). */
export function startDownload(ask: DownloadAsk): { id: number; already: boolean } {
	const known = findDownload(ask.kind, ask.title, ask.year, ask.season, ask.episode, ask.replayId);
	if (known) return { id: known.id, already: true };
	const id = addDownload({ ...ask, hasSubtitles: Boolean(ask.subtitles || ask.captions), captions: ask.captions ? JSON.stringify(ask.captions) : '' });
	mkdirSync(folderOf(id), { recursive: true });
	if (ask.subtitles) writeFileSync(subtitlesOf(id), ask.subtitles);
	queue();
	return { id, already: false };
}

/** A download stopped (if under way) and deleted with its file. */
export function removeDownload(id: number): void {
	again.delete(id);
	deleteDownloadRow(id);
	// (Under way, it still has its file open, which Windows won't delete: queue() does, once it has let go.)
	if (running?.id === id) running.stop.abort();
	else rmSync(folderOf(id), { recursive: true, force: true });
}

/** A failed download tried again, from the pieces it has. */
export function retryDownload(id: number): void {
	again.delete(id);
	updateDownload(id, { state: 'waiting', error: null });
	queue();
}

/** How far each download under way has got, for the list (live, between saves). */
export function downloadProgress(): Map<number, { done: number; total: number; bytes: number; speed: number }> {
	return new Map(running ? [[running.id, { ...running.progress }]] : []);
}

/** Space left on the disk downloads go to. */
export function freeSpace(): number | null {
	try {
		mkdirSync(DOWNLOADS_DIR, { recursive: true });
		const fs = statfsSync(DOWNLOADS_DIR);
		return fs.bavail * fs.bsize;
	} catch {
		return null;
	}
}

/**
 * Unfinished downloads carry on a little after Catalog starts. (Marked waiting straight away:
 * done 30 s later, it also marked one started meanwhile, which then said "Waiting" as it went.)
 */
export function resumeDownloads(): void {
	for (const d of listDownloads()) if (d.state === 'downloading' || d.state === 'finishing') updateDownload(d.id, { state: 'waiting' });
	setTimeout(queue, 30_000);
}

/* ------------------------------------------------------------------ the queue */

/** Minutes until a download that lost its connection tries again: this many times, then it's said to have failed. */
const AGAIN_AFTER = [1, 5, 20];
/** `resting` ends by its timer, not by the clock: a busy computer's timer can come a moment before the clock says so, and then nothing would wake it. */
const again = new Map<number, { tries: number; resting: boolean }>();
/** What passes: the connection or the video's server away for a moment (not a 404, a missing source or a video that can't be played). */
const PASSES = /fetch failed|terminated|time.?out|incomplete|requested part|answered (429|5\d\d)|ECONN|ENOTFOUND|EAI_AGAIN|socket|other side closed|reset/i;
const NEVER = /Not enough space|ENOSPC|locked video/i;

let running: { id: number; stop: AbortController; progress: { done: number; total: number; bytes: number; speed: number } } | null = null;

function queue(): void {
	if (running) return;
	const next = listDownloads()
		.filter((d) => d.state === 'waiting' && !again.get(d.id)?.resting)
		.sort((a, b) => a.id - b.id)[0];
	if (!next) return;
	running = { id: next.id, stop: new AbortController(), progress: { done: next.donePieces, total: next.totalPieces, bytes: next.bytes, speed: 0 } };
	const stop = running.stop.signal;
	download(next, stop)
		.then(() => again.delete(next.id))
		.catch((e) => {
			if (stop.aborted) return;
			const why = String((e as Error)?.message ?? e);
			const { done, total } = running!.progress;
			const tries = again.get(next.id)?.tries ?? 0;
			if (tries < AGAIN_AFTER.length && !NEVER.test(why) && PASSES.test(why)) {
				const rest = { tries: tries + 1, resting: true };
				again.set(next.id, rest);
				updateDownload(next.id, { state: 'waiting' });
				setTimeout(() => {
					rest.resting = false;
					queue();
				}, AGAIN_AFTER[tries] * 60_000).unref?.();
				return;
			}
			again.delete(next.id);
			updateDownload(next.id, { state: 'failed', error: why });
			// (A full disk isn't a fault in Catalog.)
			if (!/Not enough space|ENOSPC/.test(why)) reportProblem('error', `Download failed: ${next.title}`.slice(0, 160), { error: why, source: next.source, quality: next.height, pieces: `${done} of ${total}` });
		})
		.finally(() => {
			running = null;
			// (Its number may be another one's already.)
			if (stop.aborted && !getDownload(next.id)) {
				try {
					rmSync(folderOf(next.id), { recursive: true, force: true, maxRetries: 5 });
				} catch {}
			}
			queue();
		});
}

/* ------------------------------------------------------------------ playlists */

type Piece = { url: string; range?: [number, number]; key?: Key; sequence: number };
type Key = { url: string; iv: Uint8Array | null };
type Track = { init: Piece | null; pieces: Piece[] };
/** `copy`: what tells this very file from another of the same title (a fresh link may lead to another server's). */
type Plan = { plain: string | null; video: Track | null; audio: Track | null; duration: number; copy: string };

const fetchHeaders = (url: string, range?: [number, number]) => {
	const headers: Record<string, string> = range ? { Range: `bytes=${range[0]}-${range[0] + range[1] - 1}` } : {};
	if (url.startsWith('/')) return headers;
	const host = new URL(url).host;
	return /(^|\.)(shegu\.net|feb(?:box|cloud)\.com)$/.test(host) ? { ...FEBBOX_HEADERS, ...headers } : headers;
};

/** Fetches one of the addresses a playlist names: relay ones of this server, Showbox's directly. */
async function get(url: string, signal: AbortSignal, range?: [number, number]): Promise<Response> {
	const headers = fetchHeaders(url, range);
	const timeout = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
	if (url.startsWith('/')) return ownFetch(url, { headers, signal: timeout });
	return fetch(url, { headers, signal: timeout });
}

/**
 * The opening request for a whole-file download: only connecting and getting the headers is
 * timed (30 s). The body can then take as long as the video needs, governed only by the
 * caller's signal (the 90 s request timeout used to abort any download taking over a minute).
 */
async function getStreaming(url: string, signal: AbortSignal, range?: [number, number]): Promise<Response> {
	const headers = fetchHeaders(url, range);
	const connect = new AbortController();
	const timer = setTimeout(() => connect.abort(), 30_000);
	timer.unref?.();
	try {
		const linked = AbortSignal.any([signal, connect.signal]);
		if (url.startsWith('/')) return await ownFetch(url, { headers, signal: linked });
		return await fetch(url, { headers, signal: linked });
	} finally {
		clearTimeout(timer);
	}
}

const attrs = (line: string) => {
	const found: Record<string, string> = {};
	for (const m of line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) found[m[1]] = m[2].replace(/^"|"$/g, '');
	return found;
};
/** An address in a playlist, made whole against the playlist's own (relay addresses stay relative to this server). */
function whole(address: string, base: string): string {
	if (/^https?:/i.test(address)) return address;
	// (One starting with "/" is on the playlist's own server: this one's relay, or the Library of Congress.)
	return base.startsWith('/') ? new URL(address, `http://x${base}`).href.replace(/^http:\/\/x/, '') : new URL(address, base).href;
}

function mediaPlaylist(text: string, base: string): Track & { duration: number } {
	const track: Track & { duration: number } = { init: null, pieces: [], duration: 0 };
	let sequence = 0;
	let key: Key | undefined;
	let range: [number, number] | undefined;
	let lastEnd = 0;
	for (const raw of text.split('\n')) {
		const line = raw.trim();
		if (!line) continue;
		if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) sequence = Number(line.split(':')[1]) || 0;
		else if (line.startsWith('#EXT-X-MAP:')) {
			const a = attrs(line);
			const r = a.BYTERANGE?.split('@').map(Number);
			track.init = { url: whole(a.URI, base), range: r ? [r[1] ?? 0, r[0]] : undefined, sequence: -1 };
		} else if (line.startsWith('#EXT-X-KEY:')) {
			const a = attrs(line);
			key = a.METHOD === 'AES-128' ? { url: whole(a.URI, base), iv: a.IV ? Buffer.from(a.IV.replace(/^0x/i, '').padStart(32, '0'), 'hex') : null } : undefined;
			if (a.METHOD && a.METHOD !== 'NONE' && a.METHOD !== 'AES-128') throw new Error(`Can't download this kind of locked video (${a.METHOD})`);
		} else if (line.startsWith('#EXT-X-BYTERANGE:')) {
			const [length, offset] = line.split(':')[1].split('@').map(Number);
			range = [Number.isFinite(offset) ? offset : lastEnd, length];
			lastEnd = range[0] + length;
		} else if (line.startsWith('#EXTINF:')) track.duration += parseFloat(line.slice(8)) || 0;
		else if (!line.startsWith('#')) {
			track.pieces.push({ url: whole(line, base), range, key, sequence: sequence++ });
			range = undefined;
		}
	}
	return track;
}

/** A playlist's text, or null (and the rest left unread) when it's a video file instead. */
async function playlistText(resp: Response): Promise<string | null> {
	const reader = resp.body!.getReader();
	const chunks: Uint8Array[] = [];
	const first = await readOpening(() => reader.read(), 32);
	if (first.value) chunks.push(first.value);
	if (!new TextDecoder().decode(first.value?.subarray(0, 32)).trimStart().startsWith('#EXTM3U')) {
		reader.cancel().catch(() => {});
		return null;
	}
	for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
	return new TextDecoder().decode(Buffer.concat(chunks));
}

/** The pieces to download, for the quality and sound track asked. */
async function planFor(row: DownloadRow, signal: AbortSignal, fresh: boolean): Promise<Plan> {
	let address = '';
	if (row.kind === 'replay') {
		const replay = await findReplay(row.replayId ?? '');
		address = (replay && (await replayAnswer(replay, row.replayVersion, fresh)).url) || '';
	} else address = (await streamLink(row.shareKey ?? '', Number(row.fid), fresh)).url;
	if (!address) throw new Error("The video can't be found right now");

	const first = await get(address, signal);
	if (!first.ok) throw new Error(`The video's server answered ${first.status}`);
	// A playlist, or one plain video file (some replays): told by how it starts.
	const text = await playlistText(first);
	if (text === null) return { plain: address, video: null, audio: null, duration: 0, copy: '' };
	if (!text.includes('#EXT-X-STREAM-INF')) {
		const media = mediaPlaylist(text, address);
		if (!media.pieces.length) throw new Error("The video's playlist came incomplete");
		return { plain: null, video: media, audio: null, duration: media.duration, copy: copyOf('', media, null) };
	}

	// A choice of qualities: the one asked (H.264 before HEVC at the same height), or the best below it.
	const lines = text.split('\n').map((l) => l.trim());
	const variants: { url: string; height: number; avc: boolean; codecs: string; audio: string; bandwidth: number }[] = [];
	const audios: { group: string; url: string; lang: string; name: string; isDefault: boolean }[] = [];
	lines.forEach((line, i) => {
		if (line.startsWith('#EXT-X-STREAM-INF:')) {
			const a = attrs(line);
			const url = lines.slice(i + 1).find((l) => l && !l.startsWith('#'));
			if (!url) return;
			variants.push({
				url: whole(url, address),
				height: Number(a.RESOLUTION?.split('x')[1] ?? 0),
				avc: !/hvc1|hev1/i.test(a.CODECS ?? ''),
				codecs: a.CODECS ?? '',
				audio: a.AUDIO ?? '',
				bandwidth: Number(a.BANDWIDTH ?? 0)
			});
		} else if (line.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/.test(line)) {
			const a = attrs(line);
			if (a.URI) audios.push({ group: a['GROUP-ID'] ?? '', url: whole(a.URI, address), lang: a.LANGUAGE ?? '', name: a.NAME ?? '', isDefault: a.DEFAULT === 'YES' });
		}
	});
	if (!variants.length) throw new Error('No video in its playlist');
	const wanted = row.height || Infinity;
	const fits = variants.filter((v) => v.height <= wanted);
	const pool = fits.length ? fits : variants;
	const best = Math.max(...pool.map((v) => v.height));
	const variant = pool.filter((v) => v.height === best).sort((a, b) => Number(b.avc) - Number(a.avc) || b.bandwidth - a.bandwidth)[0];

	const videoResp = await get(variant.url, signal);
	if (!videoResp.ok) throw new Error(`The video's server answered ${videoResp.status}`);
	const video = mediaPlaylist(await videoResp.text(), variant.url);
	if (!video.pieces.length) throw new Error("The video's playlist came incomplete");
	let audio: Track | null = null;
	const group = audios.filter((a) => a.group === variant.audio);
	let audioKind = '';
	if (variant.audio && group.length) {
		const [lang, name] = row.audio.split('|');
		const spoken = (a: (typeof group)[number]) => languageNameOf(a.lang) || languageNameOf(a.name);
		const pick = group.find((a) => a.lang === lang && a.name === name) ?? group.find((a) => lang && a.lang === lang) ??
			group.find((a) => lang && spoken(a) === languageNameOf(lang)) ?? group.find((a) => a.isDefault) ?? group[0];
		audioKind = `${pick.lang} ${pick.name}`;
		const audioResp = await get(pick.url, signal);
		if (!audioResp.ok) throw new Error(`The video's server answered ${audioResp.status}`);
		audio = mediaPlaylist(await audioResp.text(), pick.url);
		if (!audio.pieces.length) throw new Error("The video's playlist came incomplete");
	}
	return { plain: null, video, audio, duration: video.duration, copy: copyOf(`${variant.height} ${variant.bandwidth} ${variant.codecs} ${audioKind}`.trim(), video, audio) };
}

const copyOf = (kind: string, video: Track, audio: Track | null) => `${kind}|${video.pieces.length}|${audio?.pieces.length ?? 0}|${Math.round((video as Track & { duration: number }).duration)}`;

/* ------------------------------------------------------------------ downloading */

const keys = new Map<string, Promise<Uint8Array>>();
function keyFor(key: Key, signal: AbortSignal): Promise<Uint8Array> {
	let found = keys.get(key.url);
	if (!found) {
		found = get(key.url, signal).then(async (r) => new Uint8Array(await r.arrayBuffer()));
		keys.set(key.url, found);
		found.catch(() => keys.delete(key.url));
	}
	return found;
}

/** One piece onto the disk (through a .part file, so a half-written one is never taken for done). */
async function fetchPiece(piece: Piece, file: string, signal: AbortSignal): Promise<number> {
	const resp = await get(piece.url, signal, piece.range);
	if (!resp.ok) throw Object.assign(new Error(`Piece answered ${resp.status}`), { status: resp.status });
	let bytes = new Uint8Array(await resp.arrayBuffer());
	// (A server that ignores the part asked for sends the whole file; and a web page is no video. A
	// proxy that honored the range but answered 200 already sent just the requested bytes.)
	if (piece.range && resp.status === 200 && bytes.length !== piece.range[1]) bytes = bytes.slice(piece.range[0], piece.range[0] + piece.range[1]);
	if ((piece.range && bytes.length !== piece.range[1]) || !bytes.length || (!piece.key && isWebPage(bytes))) throw new Error("a piece didn't download");
	if (piece.key) {
		const iv = piece.key.iv ?? Buffer.from(piece.sequence.toString(16).padStart(32, '0'), 'hex');
		const decipher = createDecipheriv('aes-128-cbc', await keyFor(piece.key, signal), iv);
		bytes = new Uint8Array(Buffer.concat([decipher.update(bytes), decipher.final()]));
	}
	writeFileSync(`${file}.part`, bytes);
	renameSync(`${file}.part`, file);
	return bytes.length;
}

const pieceName = (n: number) => String(n).padStart(5, '0');

/** Bytes already kept in a download's folder (partial pieces or a plain part), 0 when it has none. */
function folderBytes(dir: string): number {
	let total = 0;
	try {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) total += folderBytes(path);
			else if (entry.isFile()) {
				try { total += statSync(path).size; } catch {}
			}
		}
	} catch {}
	return total;
}

/** A fresh link led to another copy: its pieces don't go with those already here. */
class AnotherCopy extends Error {
	constructor(readonly plan: Plan) {
		super();
	}
}

async function download(row: DownloadRow, signal: AbortSignal): Promise<void> {
	// (The fresh link that showed the new copy is the one the next try uses: asking for the link
	// again without `fresh` hands back the cached old one, and it would never get past this.)
	let next: Plan | undefined;
	for (let tries = 0; ; tries++) {
		try {
			return await downloadCopy(row, signal, next);
		} catch (problem) {
			if (!(problem instanceof AnotherCopy) || signal.aborted) throw problem;
			if (tries >= 2) throw new Error("The video can't be found right now");
			next = problem.plan;
		}
	}
}

async function downloadCopy(row: DownloadRow, signal: AbortSignal, firstPlan?: Plan): Promise<void> {
	const dir = folderOf(row.id);
	mkdirSync(dir, { recursive: true });
	// Made into its file already, before Catalog closed: nothing left to do.
	if (existsSync(fileOf(row.id))) {
		updateDownload(row.id, { state: 'done', bytes: statSync(fileOf(row.id)).size, finished: true });
		return;
	}
	updateDownload(row.id, { state: 'downloading', error: null });
	const progress = running!.progress;
	// Asked from a title's page with captions: fetched now (one per download, as each one's turn
	// comes; not all at once). None found: it goes without.
	if (row.hasSubtitles && !existsSync(subtitlesOf(row.id))) {
		const text = await fetchCaptions(row).catch(() => null);
		if (signal.aborted) return;
		if (text) writeFileSync(subtitlesOf(row.id), text);
		else updateDownload(row.id, { hasSubtitles: false });
	}

	if (signal.aborted) return;
	let plan = firstPlan ?? await planFor(row, signal, false);
	if (signal.aborted) return;
	const free = freeSpace();
	// What's already on disk here counts toward the room needed (a retry or resume shouldn't fail its
	// own space check). Pieces need room for the remaining pieces plus the finished file; a plain file
	// becomes the finished file where it is.
	const already = folderBytes(dir);
	const roomNeeded = plan.plain ? Math.max(0, row.estimate - already) : Math.max(0, row.estimate * 2 - already);
	if (free !== null && row.estimate && free - roomNeeded < MIN_FREE) throw new Error('Not enough space on this computer');

	const series: { name: 'v' | 'a'; track: (p: Plan) => Track | null }[] = [
		{ name: 'v', track: (p) => p.video },
		{ name: 'a', track: (p) => p.audio }
	];
	if (plan.plain) {
		// A fresh link can lead to a plain file after pieces were started: those pieces aren't part of it.
		for (const s of series) rmSync(join(dir, s.name), { recursive: true, force: true });
		for (const name of ['v-mp4', 'a-mp4']) rmSync(join(dir, name), { recursive: true, force: true });
		await downloadWhole(row, plan.plain, signal);
		return;
	}
	// Switching from a plain file to pieces leaves no stale plain part behind.
	rmSync(`${fileOf(row.id)}.part`, { force: true });

	// Pieces from before are only of use when they're this copy's (they were mixed with another's until 2026-12-27).
	// A folder with pieces but no copy.txt is from an older Catalog: unknown copy, so start them again.
	const copyFile = join(dir, 'copy.txt');
	const before = existsSync(copyFile) ? readFileSync(copyFile, 'utf8') : null;
	const hasOldPieces = series.some((s) => existsSync(join(dir, s.name)) && readdirSync(join(dir, s.name)).length > 0);
	if (before !== plan.copy && (before !== null || hasOldPieces)) {
		for (const s of series) rmSync(join(dir, s.name), { recursive: true, force: true });
		progress.bytes = 0;
		updateDownload(row.id, { bytes: 0 });
	}
	writeFileSync(copyFile, plan.copy);
	const jobs: { folder: string; index: number | 'init' }[] = [];
	for (const s of series) {
		const track = s.track(plan);
		if (!track) continue;
		mkdirSync(join(dir, s.name), { recursive: true });
		if (track.init) jobs.push({ folder: s.name, index: 'init' });
		track.pieces.forEach((_, i) => jobs.push({ folder: s.name, index: i }));
	}
	const fileFor = (job: (typeof jobs)[number]) => join(dir, job.folder, job.index === 'init' ? 'init.mp4' : pieceName(job.index));
	const pieceFor = (p: Plan, job: (typeof jobs)[number]) => {
		const track = (job.folder === 'v' ? p.video : p.audio)!;
		return job.index === 'init' ? track.init! : track.pieces[job.index];
	};

	const todo = jobs.filter((job) => !existsSync(fileFor(job)));
	progress.total = jobs.length;
	progress.done = jobs.length - todo.length;
	updateDownload(row.id, { totalPieces: progress.total, donePieces: progress.done, duration: plan.duration });

	// A link that ran out: a fresh one, shared by every piece that found it out. (A failed refresh
	// is let go of at once, so the next piece asks again; a good one is shared for half a minute.)
	let refreshing: Promise<Plan> | null = null;
	const freshPlan = (): Promise<Plan> => {
		if (refreshing) return refreshing;
		const work: Promise<Plan> = planFor(row, signal, true).then((fresh) => {
			if (fresh.copy !== plan.copy) throw new AnotherCopy(fresh);
			return fresh;
		});
		refreshing = work;
		void work.then(
			() => setTimeout(() => { if (refreshing === work) refreshing = null; }, 30_000).unref?.(),
			() => { if (refreshing === work) refreshing = null; }
		);
		return work;
	};

	const started = Date.now();
	let gotThisTime = 0;
	let lastSave = 0;
	let at = 0;
	let failed = false;
	let firstError: unknown;
	const worker = async () => {
		while (at < todo.length && !signal.aborted && !failed) {
			const job = todo[at++];
			let tries = 0;
			for (;;) {
				try {
					const bytes = await fetchPiece(pieceFor(plan, job), fileFor(job), signal);
					progress.bytes += bytes;
					gotThisTime += bytes;
					break;
				} catch (e) {
					if (signal.aborted) throw e;
					// (Another worker found out that the copy is another one, or gave up.)
					if (failed) return;
					if (++tries >= 4) throw new Error(`A piece wouldn't download (${(e as Error).message})`);
					// Refused (the link's run out) or nothing: a new link, after a moment.
					await new Promise((r) => setTimeout(r, 2000 * tries));
					if (tries >= 2) plan = await freshPlan();
				}
			}
			progress.done++;
			progress.speed = gotThisTime / Math.max(1, (Date.now() - started) / 1000);
			if (Date.now() - lastSave > 3000) {
				lastSave = Date.now();
				updateDownload(row.id, { donePieces: progress.done, bytes: progress.bytes });
			}
		}
	};
	await Promise.allSettled(Array.from({ length: AT_ONCE }, () => worker().catch((error: unknown) => {
		if (!failed) {
			failed = true;
			firstError = error;
		}
		throw error;
	})));
	if (failed) throw firstError;
	if (signal.aborted) return;

	updateDownload(row.id, { state: 'finishing', donePieces: progress.done, bytes: progress.bytes });
	const made: Series[] = [];
	for (const s of series) {
		const folder = join(dir, s.name);
		if (!existsSync(folder)) continue;
		const pieces = readdirSync(folder).filter((f) => /^\d+$/.test(f)).sort().map((f) => join(folder, f));
		const init = join(folder, 'init.mp4');
		if (existsSync(init)) made.push({ init: readFileSync(init), pieces });
		else made.push(fromTs(pieces, join(dir, `${s.name}-mp4`)));
	}
	const out = fileOf(row.id);
	const size = flattenToMp4(made, `${out}.part`);
	renameSync(`${out}.part`, out);
	for (const name of ['v', 'a', 'v-mp4', 'a-mp4', 'copy.txt']) rmSync(join(dir, name), { recursive: true, force: true });
	updateDownload(row.id, { state: 'done', bytes: size, finished: true });
}

/** TS pieces (replays) as fragmented MP4, by mux.js, ready to be made into one file. */
function fromTs(pieces: string[], folder: string): Series {
	mkdirSync(folder, { recursive: true });
	const transmuxer = new muxjs.mp4.Transmuxer({ remux: true });
	let init: Uint8Array | null = null;
	const out: string[] = [];
	transmuxer.on('data', (segment: { initSegment: Uint8Array; data: Uint8Array }) => {
		init ??= segment.initSegment.slice();
		const file = join(folder, pieceName(out.length));
		writeFileSync(file, segment.data);
		out.push(file);
	});
	for (const piece of pieces) {
		transmuxer.push(readFileSync(piece));
		transmuxer.flush();
	}
	if (!init) throw new Error("The video's pieces couldn't be read");
	return { init, pieces: out };
}

/** A video that's one plain file (not pieces): downloaded in parts of 8 MB, carrying on where it stopped. */
async function downloadWhole(row: DownloadRow, address: string, signal: AbortSignal): Promise<void> {
	let last = 0;
	for (let tries = 0; ; ) {
		try {
			return await wholeFile(row, address, signal);
		} catch (problem) {
			// Only a resumable partial file counts as progress. A 200 stream starts over from zero
			// each time, so without its marker (copy.txt) it must not reset the retry count.
			const resumable = existsSync(join(folderOf(row.id), 'copy.txt'));
			if (resumable && running!.progress.bytes > last) tries = 0;
			last = running!.progress.bytes;
			if (signal.aborted || ++tries >= 4) throw problem;
			await new Promise((done) => setTimeout(done, 2000 * tries));
			// (The link may have run out.)
			if (tries >= 2) address = (await planFor(row, signal, true)).plain ?? address;
		}
	}
}

async function wholeFile(row: DownloadRow, address: string, signal: AbortSignal): Promise<void> {
	const out = fileOf(row.id);
	const part = `${out}.part`;
	const sizeFile = join(folderOf(row.id), 'copy.txt');
	const progress = running!.progress;
	const STEP = 8 * 1024 ** 2;
	const head = await getStreaming(address, signal, [0, 1]);
	if (head.status === 200) {
		// A server that ignores Range sends the whole video in this one response: keep it as it
		// streams in, from the start. (Such a server can't continue a part, so a retry starts over.)
		const encoded = head.headers.get('content-encoding');
		const declared = !encoded || encoded === 'identity' ? Number(head.headers.get('content-length') ?? 0) || 0 : 0;
		if (!head.body) throw new Error("The video's server sent nothing");
		const mime = (head.headers.get('content-type') ?? '').toLowerCase();
		if (/text\/html|application\/xhtml/.test(mime)) {
			await head.body.cancel().catch(() => {});
			throw new Error("The video's server sent a web page, not a video");
		}
		rmSync(part, { force: true });
		rmSync(sizeFile, { force: true });
		progress.total = declared ? Math.ceil(declared / STEP) : 0;
		progress.done = 0;
		progress.bytes = 0;
		const began = Date.now();
		let lastSave = 0;
		let have = 0;
		const fd = openSync(part, 'w');
		const reader = head.body.getReader();
		let opening = new Uint8Array(0);
		let checkedOpening = false;
		try {
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				if (signal.aborted) {
					await reader.cancel().catch(() => {});
					return;
				}
				if (!value?.length) continue;
				let chunk: Uint8Array = value;
				if (!checkedOpening) {
					const joined = new Uint8Array(opening.length + chunk.length);
					joined.set(opening);
					joined.set(chunk, opening.length);
					if (joined.length < openingLength) {
						opening = joined;
						continue;
					}
					if (isWebPage(joined)) {
						await reader.cancel().catch(() => {});
						throw new Error("The video's server sent a web page, not a video");
					}
					checkedOpening = true;
					opening = new Uint8Array(0);
					chunk = joined;
				}
				writeSync(fd, chunk, 0, chunk.length, have);
				have += chunk.length;
				progress.bytes = have;
				progress.done = Math.ceil(have / STEP);
				progress.speed = have / Math.max(1, (Date.now() - began) / 1000);
				if (Date.now() - lastSave > 3000) {
					lastSave = Date.now();
					updateDownload(row.id, { donePieces: progress.done, totalPieces: progress.total, bytes: have });
				}
			}
			if (!checkedOpening && opening.length) {
				if (isWebPage(opening)) throw new Error("The video's server sent a web page, not a video");
				writeSync(fd, opening, 0, opening.length, have);
				have += opening.length;
				progress.bytes = have;
			}
		} finally {
			closeSync(fd);
		}
		if (signal.aborted) return;
		if (declared && have !== declared) throw new Error('The video arrived incomplete');
		if (!have) throw new Error("The video didn't download");
		if (!progress.total) progress.total = Math.ceil(have / STEP);
		progress.done = progress.total;
		updateDownload(row.id, { donePieces: progress.done, totalPieces: progress.total, bytes: have });
		renameSync(part, out);
		rmSync(sizeFile, { force: true });
		updateDownload(row.id, { state: 'done', bytes: have, finished: true });
		return;
	}
	const total = head.status === 206 ? Number(/^bytes 0-0\/(\d+)$/.exec(head.headers.get('content-range') ?? '')?.[1] ?? 0) : 0;
	head.body?.cancel().catch(() => {});
	if (head.status !== 206) throw new Error(`The video's server answered ${head.status}`);
	if (!Number.isSafeInteger(total) || total <= 0) throw new Error("The video's server won't say how big it is");
	progress.total = Math.ceil(total / STEP);
	// What's here from before, only when its marker says it's of this very file. A partial from a
	// server that ignored Range (streamed as 200) has no marker and must never be resumed as ours.
	const same = existsSync(sizeFile) && readFileSync(sizeFile, 'utf8') === String(total);
	let have = same && existsSync(part) ? statSync(part).size : 0;
	if (have > total) have = 0;
	if (!same) rmSync(part, { force: true });
	writeFileSync(sizeFile, String(total));
	progress.bytes = have;
	progress.done = Math.ceil(have / STEP);
	const started = Date.now();
	const from = have;
	const fd = openSync(part, have ? 'r+' : 'w');
	try {
		while (have < total && !signal.aborted) {
			const length = Math.min(STEP, total - have);
			const resp = await get(address, signal, [have, length]);
			if (resp.status === 200) {
				// The server ignored the range and sent the whole video: start the file over.
				const bytes = new Uint8Array(await resp.arrayBuffer());
				if (bytes.length !== total) throw new Error('The video arrived incomplete');
				have = 0;
				writeSync(fd, bytes, 0, bytes.length, have);
				have += bytes.length;
				progress.bytes = have;
				continue;
			}
			if (resp.status !== 206 || resp.headers.get('content-range') !== `bytes ${have}-${have + length - 1}/${total}`) {
				await resp.body?.cancel();
				throw new Error("The video's server didn't send the requested part");
			}
			const bytes = new Uint8Array(await resp.arrayBuffer());
			if (bytes.length !== length) throw new Error("The video's server sent an incomplete part");
			writeSync(fd, bytes, 0, bytes.length, have);
			have += bytes.length;
			progress.bytes = have;
			progress.done = Math.ceil(have / STEP);
			progress.speed = (have - from) / Math.max(1, (Date.now() - started) / 1000);
			updateDownload(row.id, { donePieces: progress.done, totalPieces: progress.total, bytes: have });
		}
	} finally {
		closeSync(fd);
	}
	if (signal.aborted) return;
	renameSync(part, out);
	rmSync(sizeFile, { force: true });
	updateDownload(row.id, { state: 'done', bytes: total, finished: true });
}

/** For the API, so it has one place to read downloads from. */
export { getDownload, listDownloads };
