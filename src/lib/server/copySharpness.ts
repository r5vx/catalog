/**
 * How sharp each copy of a video really is: its picture's bit rate (Mbps), not the "1080p" its
 * source calls it. Diary of a Wimpy Kid: Dog Days (2026-11-08) said 1080p everywhere, but
 * Showbox's copy was a small YIFY rip at 2.2 Mbps, enlarged; 7Movies' "5 Mbps" was really 2.9;
 * Vidfast's was 7.3. The player's Files menu shows each copy's Mbps and marks the sharpest, and a
 * movie starts on the highest measured compatible HD copy ready at Play (WatchPlayer.svelte).
 *
 * Kept per copy (the same key as copy-audio: Showbox file number, or another source's share key)
 * in the library, for good: a copy's file doesn't change. Learned two ways: the player measures
 * the pieces it really loads (the most trusted), or this file loads two pieces of a copy nobody
 * has played (or, when its playlist gives each piece's size, reads them without loading any).
 */
import { getOrderCache, saveOrderCache } from './db/queries';
import { streamLink } from './streamLink';
import { ownFetch } from './ownFetch';
import { dashFacts, isDashUrl } from './dashManifest';

export type Sharpness = { mbps: number; height: number; from: 'played' | 'measured'; at: number };

// ("2": the ones before were measured from a film's first 24 s, far too low for most, 2026-12-14.)
const keyFor = (copy: string) => `copy-sharpness2|${copy}`;
const minutesKey = (copy: string) => `copy-minutes|${copy}`;
const FEBBOX_HEADERS = { Referer: 'https://www.febcloud.com/', Origin: 'https://www.febcloud.com' };

/** How long a measured copy runs, in minutes: used to tell one cut of a film from another by length. */
export function keptMinutes(key: string): number {
	const kept = getOrderCache(minutesKey(key));
	const value = Number(kept?.value);
	return Number.isFinite(value) && value > 0 ? value : 0;
}

function noteMinutes(key: string, minutes: number): void {
	if (!key || !(minutes > 0.05 && minutes < 24 * 60)) return;
	saveOrderCache(minutesKey(key), Math.round(minutes * 10) / 10, Date.now());
}

export function keptSharpness(keys: string[]): Record<string, Sharpness> {
	const out: Record<string, Sharpness> = {};
	for (const key of keys) {
		const kept = getOrderCache(keyFor(key))?.value as Sharpness | undefined;
		if (kept && Number(kept.mbps) > 0) out[key] = kept;
	}
	return out;
}

/** Saved, except that a measured guess never replaces what a player really saw. */
export function noteSharpness(key: string, mbps: number, height: number, from: Sharpness['from']): Sharpness | null {
	if (!key || !(mbps > 0.05 && mbps < 200)) return null;
	const before = keptSharpness([key])[key];
	if (before?.from === 'played' && from === 'measured') return before;
	const value: Sharpness = { mbps: Math.round(mbps * 10) / 10, height: Math.round(height) || 0, from, at: Date.now() };
	saveOrderCache(keyFor(key), value, value.at);
	return value;
}

/**
 * One of a playlist's addresses: this server's relay ones through itself, the rest directly.
 * The relay is asked as the progress-bar pictures ask (`whole=1`): as a player asks, a 7Movies or
 * Movy copy started downloading whole, 10 pieces at once, and the film playing (Showbox's) waited
 * 20 s for a piece (Diary of a Wimpy Kid: Dog Days, 2026-11-09).
 */
async function get(url: string, timeout = 20_000): Promise<Response> {
	const signal = AbortSignal.timeout(timeout);
	if (url.startsWith('/')) return ownFetch(/[?&]whole=1/.test(url) ? url : `${url}${url.includes('?') ? '&' : '?'}whole=1`, { signal });
	const host = new URL(url).host;
	const own = /(^|\.)(shegu\.net|feb(?:box|cloud)\.com)$/.test(host) ? FEBBOX_HEADERS : {};
	return fetch(url, { headers: own, signal });
}

function whole(address: string, base: string): string {
	if (/^https?:/i.test(address) || address.startsWith('/')) return address;
	return base.startsWith('/') ? new URL(address, `http://x${base}`).href.replace(/^http:\/\/x/, '') : new URL(address, base).href;
}

const attrs = (line: string) => {
	const found: Record<string, string> = {};
	for (const m of line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) found[m[1]] = m[2].replace(/^"|"$/g, '');
	return found;
};

type Piece = { url: string; seconds: number; bytes: number | null; range: string | null };

/** A direct MP4 (Archive, AllAnime, Rive MP4 servers) rather than an HLS playlist. */
function isDirectMediaUrl(url: string): boolean {
	try {
		const parsed = new URL(url, 'http://x');
		return /[?&]direct=1(?:\b|&|$)/.test(parsed.search) || /\.(?:mp4|m4v|webm|mkv)$/i.test(parsed.pathname);
	} catch {
		return false;
	}
}

/** A byte range of a direct file, without loading the whole film to find its duration. */
async function rangeOf(url: string, start: number, end: number): Promise<{ bytes: Buffer; total: number }> {
	const range = `bytes=${start}-${end}`;
	const signal = AbortSignal.timeout(30_000);
	let response: Response;
	if (url.startsWith('/')) response = await ownFetch(url, { headers: { Range: range }, signal });
	else {
		const host = new URL(url).host;
		const own = /(^|\.)(shegu\.net|feb(?:box|cloud)\.com)$/.test(host) ? FEBBOX_HEADERS : {};
		response = await fetch(url, { headers: { ...own, Range: range }, signal });
	}
	const bytes = Buffer.from(await response.arrayBuffer());
	let total = 0;
	const contentRange = /^bytes \d+-\d+\/(\d+)/.exec(response.headers.get('content-range') ?? '');
	if (contentRange) total = Number(contentRange[1]);
	else if (response.status === 200) total = bytes.length;
	return { bytes, total: total || bytes.length };
}

/**
 * A direct file's average picture bitrate: its whole size over the duration in its MP4 `moov`.
 * Reading the box table and `mvhd` takes a few small Range requests; without this, asking the
 * old HLS reader for such a URL downloaded it as text and found no playlist (Internet Archive,
 * AllAnime, Rive's MP4 servers all showed no Mbps).
 */
async function mp4Bitrate(url: string): Promise<{ mbps: number; height: number; minutes: number } | null> {
	const first = await rangeOf(url, 0, 65535);
	let total = first.total;
	const head = first.bytes;
	let moov: Buffer | null = null;
	let pos = 0;
	for (let guard = 0; guard < 24 && pos + 8 <= total; guard++) {
		const box = pos + 16 <= head.length
			? head.subarray(pos, pos + 16)
			: (await rangeOf(url, pos, Math.min(pos + 15, total - 1))).bytes;
		if (box.length < 8) break;
		let size = box.readUInt32BE(0);
		const type = box.toString('latin1', 4, 8);
		if (size === 1) {
			if (box.length < 16) break;
			size = Number(box.readBigUInt64BE(8));
		} else if (size === 0) size = total - pos;
		if (!Number.isFinite(size) || size < 8) break;
		if (type === 'moov') {
			moov = pos + size <= head.length
				? head.subarray(pos, pos + size)
				: (await rangeOf(url, pos, pos + size - 1)).bytes;
			break;
		}
		pos += size;
	}
	if (!moov) return null;
	const at = moov.indexOf('mvhd');
	if (at < 8) return null;
	const version = moov[at + 4];
	let timescale = 0;
	let duration = 0;
	if (version === 1) {
		timescale = moov.readUInt32BE(at + 24);
		duration = Number(moov.readBigUInt64BE(at + 32));
	} else {
		timescale = moov.readUInt32BE(at + 16);
		duration = moov.readUInt32BE(at + 20);
	}
	if (!timescale || !duration) return null;
	const seconds = duration / timescale;
	if (!(seconds >= 5 && seconds <= 6 * 60 * 60)) return null;
	const mbps = (total * 8) / seconds / 1e6;
	return mbps > 0.05 && mbps < 200 ? { mbps, height: 0, minutes: Math.round(seconds / 6) / 10 } : null;
}

/**
 * The copy's picture bit rate, from its playlist: the level a 1080p screen would play (the
 * highest up to 1080p, else the highest there is), then two pieces of it a little way in.
 */
async function measureUrl(url: string): Promise<{ mbps: number; height: number; minutes: number } | null> {
	if (isDashUrl(url)) {
		// A DASH manifest lists the video levels' bandwidths directly. (Movy's Frieren copies
		// are VP9/Opus WebM DASH: no HLS playlist to sample.)
		const signal = AbortSignal.timeout(30_000);
		const answer = url.startsWith('/') ? await ownFetch(url, { signal }) : await fetch(url, { signal });
		if (!answer.ok) return null;
		const facts = dashFacts(await answer.text());
		return facts ? { mbps: facts.mbps, height: facts.height, minutes: Math.round(facts.seconds / 6) / 10 } : null;
	}
	if (isDirectMediaUrl(url)) return mp4Bitrate(url);
	let base = url;
	let text = await (await get(base)).text();
	let height = 0;
	if (text.includes('#EXT-X-STREAM-INF')) {
		const lines = text.split('\n');
		const levels: { address: string; height: number; bandwidth: number }[] = [];
		for (let i = 0; i < lines.length; i++) {
			if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
			const a = attrs(lines[i]);
			const address = lines.slice(i + 1).find((l) => l.trim() && !l.startsWith('#'))?.trim();
			if (address) levels.push({ address, height: Number(a.RESOLUTION?.split('x')[1] ?? 0), bandwidth: Number(a.BANDWIDTH ?? 0) });
		}
		const upTo1080 = levels.filter((l) => l.height && l.height <= 1100);
		const pool = upTo1080.length ? upTo1080 : levels;
		const best = pool.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)[0];
		if (!best) return null;
		height = best.height;
		base = whole(best.address, base);
		text = await (await get(base)).text();
	}
	const pieces: Piece[] = [];
	let seconds = 0;
	let range: string | null = null;
	for (const raw of text.split('\n')) {
		const line = raw.trim();
		if (line.startsWith('#EXTINF:')) seconds = parseFloat(line.slice(8)) || 0;
		else if (line.startsWith('#EXT-X-BYTERANGE:')) range = line.slice(17);
		else if (line && !line.startsWith('#')) {
			const length = range ? Number(range.split('@')[0]) : null;
			pieces.push({ url: whole(line, base), seconds, bytes: length && length > 0 ? length : null, range });
			seconds = 0;
			range = null;
		}
	}
	const timed = pieces.filter((p) => p.seconds > 0);
	if (timed.length < 2) return null;
	// Byte ranges: every piece's size is in the playlist already.
	if (timed.every((p) => p.bytes)) {
		const bytes = timed.reduce((sum, p) => sum + (p.bytes ?? 0), 0);
		const time = timed.reduce((sum, p) => sum + p.seconds, 0);
		return { mbps: (bytes * 8) / time / 1e6, height, minutes: Math.round((time / 60) * 10) / 10 };
	}
	// Otherwise two pieces, a fifth and a half of the way in (past any quiet opening titles).
	const picks = [timed[Math.floor(timed.length * 0.2)], timed[Math.floor(timed.length * 0.5)]].filter((p, i, all) => p && all.indexOf(p) === i);
	let bytes = 0;
	let time = 0;
	for (const piece of picks) {
		const resp = await get(piece.url, 45_000);
		if (!resp.ok) continue;
		bytes += (await resp.arrayBuffer()).byteLength;
		time += piece.seconds;
	}
	return time > 0 && bytes > 0 ? { mbps: (bytes * 8) / time / 1e6, height, minutes: Math.round((timed.reduce((sum, p) => sum + p.seconds, 0) / 60) * 10) / 10 } : null;
}

const minuteAsks = new Map<string, Promise<number>>();

/** Measures just how long a copy runs (for a film's cuts) when no earlier measurement knows it. */
export function ensureMinutes(key: string, shareKey: string, fid: number): Promise<number> {
	const kept = keptMinutes(key);
	if (kept) return Promise.resolve(kept);
	const running = minuteAsks.get(key);
	if (running) return running;
	const work = (async () => {
		try {
			const link = await streamLink(shareKey, fid);
			if (!link?.url) return 0;
			const found = await measureUrl(link.url);
			if (!found) return 0;
			noteMinutes(key, found.minutes);
			return found.minutes;
		} catch {
			return 0;
		}
	})().finally(() => minuteAsks.delete(key));
	minuteAsks.set(key, work);
	return work;
}

/** Copies being measured right now (one ask per copy, however many screens ask). */
const measuring = new Map<string, Promise<Sharpness | null>>();

/** Measures a copy nobody has played yet, and keeps the answer. Null when it can't be had. */
export function measureCopy(key: string, shareKey: string, fid: number): Promise<Sharpness | null> {
	const kept = keptSharpness([key])[key];
	if (kept) return Promise.resolve(kept);
	const running = measuring.get(key);
	if (running) return running;
	const work = (async () => {
		try {
			const link = await streamLink(shareKey, fid);
			if (!link?.url) return null;
			const found = await measureUrl(link.url);
			if (found) noteMinutes(key, found.minutes);
			return found ? noteSharpness(key, found.mbps, found.height, 'measured') : null;
		} catch {
			return null;
		}
	})().finally(() => measuring.delete(key));
	measuring.set(key, work);
	return work;
}

type Copy = { fid: number; shareKey?: string; source?: string; pendingLink?: boolean; hevc?: boolean };

/** Sample only confirmed movie streams. Later title-page answers can add a copy to the same work. */
export function measureFilmAhead(
	filmShareKey: string, showbox: Copy | undefined, files: Copy[], sampled = new Set<string>(), measured?: () => void
): void {
	function sample(key: string, shareKey: string, fid: number) {
		if (sampled.has(key)) return;
		sampled.add(key);
		if (keptSharpness([key])[key]) return;
		void measureCopy(key, shareKey, fid).then(answer => {
			if (answer) measured?.();
		}).catch(() => {});
	}
	if (filmShareKey && showbox && !showbox.source) {
		sample(showbox.shareKey ?? `fid:${showbox.fid}`, filmShareKey, showbox.fid);
	}
	for (const file of files) {
		const key = file.shareKey;
		if (!key || file.pendingLink || file.hevc || !/^(vidfast|rive|vixsrc|hydrahd|movy|vidrift):(?:movie|tv):/.test(key)) continue;
		sample(key, key, file.fid);
	}
}

type EpisodeCopy = Copy & { unverifiedAudio?: boolean };

/**
 * A TV title-page preview has the episode's playable copies listed but has never measured them.
 * Read each copy's bitrate/height in the background (three at a time), so Watch can pick the
 * highest-quality one when the person has let the checks finish. The client also ensures
 * measurements on an automatic start; both share measureCopy's in-flight map, so nothing is
 * measured twice.
 */
export function measureEpisodeAhead(files: EpisodeCopy[], episodeShare: string): void {
	const seen = new Set<string>();
	const queue: { key: string; shareKey: string; fid: number }[] = [];
	for (const file of files) {
		if (!file.fid || file.pendingLink || file.unverifiedAudio) continue;
		const key = file.shareKey ?? `fid:${file.fid}`;
		if (seen.has(key)) continue;
		seen.add(key);
		queue.push({ key, shareKey: file.shareKey ?? episodeShare, fid: file.fid });
	}
	let active = 0;
	const next = () => {
		while (active < 3 && queue.length) {
			const job = queue.shift()!;
			active++;
			void measureCopy(job.key, job.shareKey, job.fid).catch(() => {}).finally(() => {
				active--;
				next();
			});
		}
	};
	next();
}
