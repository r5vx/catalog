/**
 * 7Movies (7movies.ac): a place to watch films and TV that Showbox may not have, or not yet.
 * Its player lives on embed.vidrift.net and is asked by TMDB id, season and episode — the same
 * numbers Catalog already uses — so nothing needs searching for or lining up.
 *
 * Its lookups answer plain requests (found with `npm run probe -- 7movies.ac`):
 *   - `/api/boot/<tv|movie>/<id>[/<season>/<episode>]` answers with the Orion server's playlist
 *     and a playback token. Orion is HEVC only (1080p/720p/480p), from a video server that lets
 *     any page play it, so its pieces go straight to the player.
 *   - Its opening answer usually names BigBang (`bigbangUrl`/`bigbangFallback`): a proper H.264
 *     HLS stream with 1080p/720p/480p. Some copies' BigBang is absent; then `/api/source/...` with
 *     its `playbackToken` answers with Atlas, an H.264 server that now wraps TS in PNG `tsDa`
 *     chunks and leaves many pieces as 72-byte WebP placeholders (fix uses BigBang first).
 * vidrift only answers its own player (Referer and Origin), so its playlists — and the H.264
 * server's pieces — come through Catalog's relay (`/api/watch/relay`).
 */
import type { FileOption } from '../showbox';
import { trustVideoHost } from '../relayHosts';
import { noteSourceAnswer } from '../sourceAnswers';
import { noteRateLimited, sourceFetch } from '../siteRefusals';

const BASE = 'https://embed.vidrift.net';
const PLAYER = `${BASE}/embed2/play`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const MINUTE = 60 * 1000;

/** What vidrift's servers expect to be asked with. */
export const VIDRIFT_HEADERS = { 'User-Agent': UA, Referer: PLAYER, Origin: BASE };
/** Rigel's video host refuses any request that carries a Referer (so its own page sends none). */
export const RIGEL_HEADERS = { 'User-Agent': UA };

/** vidrift's own addresses: the relay fetches these with its player's headers. */
export function isVidriftVideo(url: URL): boolean {
	return url.protocol === 'https:' && (url.hostname === 'vidrift.net' || url.hostname.endsWith('.vidrift.net'));
}

/** Video servers that let any page play their pieces: left out of the relay, so they go straight to the player. */
export function playsDirect(url: URL): boolean {
	return url.protocol === 'https:' && url.hostname.endsWith('.hakunaymatata.com');
}

/** HEVC (Orion: sharper for its size, but not every TV can play it) or H.264 (plays anywhere). */
export type VidriftKind = 'hevc' | 'avc';
type What = { type: 'tv' | 'movie'; id: number; season: number; episode: number };

/** A 7Movies file's share key: `vidrift:<tv|movie>:<TMDB id>:<season>:<episode>:<hevc|avc>`. */
export function vidriftShareKey(what: What, kind: VidriftKind): string {
	return `vidrift:${what.type}:${what.id}:${what.season}:${what.episode}:${kind}`;
}

export function parseVidriftShareKey(shareKey: string): (What & { kind: VidriftKind }) | null {
	const m = shareKey.match(/^vidrift:(tv|movie):(\d+):(\d+):(\d+):(hevc|avc)$/);
	if (!m) return null;
	return { type: m[1] as 'tv' | 'movie', id: Number(m[2]), season: Number(m[3]), episode: Number(m[4]), kind: m[5] as VidriftKind };
}

/** An Orion playlist that didn't validate is not offered again for a while; AVC still plays. */
const hevcBroken = new Map<string, number>();
function noteHevcBroken(what: What, broken: boolean) {
	if (broken) hevcBroken.set(vidriftShareKey(what, 'hevc'), Date.now());
	else hevcBroken.delete(vidriftShareKey(what, 'hevc'));
}
export function vidriftCopyBroken(file: Pick<FileOption, 'source' | 'hevc' | 'shareKey'>): boolean {
	if (file.source !== '7Movies' || !file.hevc || !file.shareKey) return false;
	const at = hevcBroken.get(file.shareKey);
	return Boolean(at && Date.now() - at < 10 * MINUTE);
}

/**
 * 7Movies' two copies of a film or episode (fids -4 and -3, like Aniwave's -1 and -2). The H.264
 * one comes first, so it's the one picked: it goes up to 1080p where Orion's HEVC often stops at
 * 720p (the owner's call, 2026-10-10).
 */
export function vidriftCopies(what: What): FileOption[] {
	const avc: FileOption = { fid: -4, quality: 'HD', name: '7Movies', size: '', source: '7Movies', shareKey: vidriftShareKey(what, 'avc') };
	const hevc: FileOption = { fid: -3, quality: 'HD', name: '7Movies · Orion (HEVC)', size: '', source: '7Movies', hevc: true, shareKey: vidriftShareKey(what, 'hevc') };
	return vidriftCopyBroken(hevc) ? [avc] : [avc, hevc];
}

/* ------------------------------------------------ asking */

const path = (what: What) =>
	what.type === 'tv' ? `tv/${what.id}/${what.season}/${what.episode}` : `movie/${what.id}`;

type Failure = 'refused' | 'rate limited' | 'server error' | 'no answer';
type Result<T> = T | Failure;

function retryAfterMs(response: Response, fallback = 60_000): number {
	const raw = response.headers.get('retry-after');
	if (raw) {
		const seconds = Number(raw);
		if (Number.isFinite(seconds) && seconds > 0) return Math.min(30 * 60_000, Math.max(1000, seconds * 1000));
		const at = Date.parse(raw);
		if (Number.isFinite(at)) return Math.min(30 * 60_000, Math.max(1000, at - Date.now()));
	}
	return fallback;
}

async function ask<T>(url: string, timeout = 15000, deadline?: number): Promise<Result<T>> {
	try {
		const response = await sourceFetch('7Movies', url, { headers: VIDRIFT_HEADERS, timeout, deadline });
		if (response.status === 429) {
			noteRateLimited('7Movies', retryAfterMs(response, 60_000));
			return 'rate limited';
		}
		if (response.status === 403) return 'refused';
		if (!response.ok) {
			if (response.status >= 500) {
				const wait = retryAfterMs(response, 0);
				if (wait > 0 && !url.includes('/api/source/')) {
					noteRateLimited('7Movies', wait);
					return 'rate limited';
				}
				return 'server error';
			}
			return 'no answer';
		}
		const body = await response.json();
		return body && typeof body === 'object' ? body as T : 'no answer';
	} catch {
		return 'no answer';
	}
}

/** Availability, prefetch and playback share one deadline. Keep late successes,
 * but don't queue another request while the first one is still running. */
function shared<T extends object>(budget: number) {
	const pending = new Map<string, Promise<Result<T>>>();
	const cache = new Map<string, { value: Result<T>; until: number }>();
	return async (key: string, fresh: boolean, load: () => Promise<Result<T>>): Promise<Result<T>> => {
		const running = pending.get(key);
		if (running) return running;
		const known = cache.get(key);
		if (known && Date.now() < known.until && (!fresh || typeof known.value === 'string')) return known.value;
		const work = new Promise<Result<T>>((resolve) => {
			const timer = setTimeout(() => resolve('no answer'), budget);
			// A browser request can outlive the caller. Allow a late success, but
			// never let a hung transport pin this title until Catalog restarts.
			const expire = setTimeout(() => pending.delete(key), budget + 30_000);
			expire.unref();
			load().catch(() => 'no answer' as const).then((value) => {
				clearTimeout(timer);
				clearTimeout(expire);
				if (pending.get(key) !== work) return;
				pending.delete(key);
				const ttl = value === 'no answer' ? 30_000 : value === 'refused' ? MINUTE : value === 'rate limited' ? 5_000 : value === 'server error' ? 60_000 : 20 * MINUTE;
				const entry = { value, until: Date.now() + ttl };
				cache.set(key, entry);
				setTimeout(() => {
					if (cache.get(key) === entry) cache.delete(key);
				}, ttl).unref();
				resolve(value);
			});
		});
		pending.set(key, work);
		return work;
	};
}

type Boot = {
	meta?: {
		playbackToken?: string;
		unreleased?: unknown;
		orionStreams?: { url: string }[] | null;
		bigbangCodec?: string;
		bigbangUrl?: string;
		bigbangFallback?: string;
		provider?: string;
		hint?: string;
		off?: string[];
		/** Rigel (direct MP4s): 1 behind the rest, 2 leading. */
		rigel?: number;
		/** Polaris (partner H.264 library): present, and first, when the server has marked it. */
		nx?: number;
		nxFirst?: number;
		anime?: unknown;
	};
};

// In-page requests to 7Movies are queued one at a time (1.5 s apart), and the
// 5 s request pacing plus a 4–7 s page load can make the second of two concurrent
// checks wait over 12 s. Too short a boot budget turned ordinary lookups into
// "no answer" across a whole inventory lane.
const BOOT_BUDGET = 90_000;
const CHECK_BUDGET = 110_000;
const shareBoot = shared<Boot>(BOOT_BUDGET);
const STREAM_BUDGET = 16_000;
type StreamProvider = 'bigbang' | 'atlas' | 'orion' | 'rigel' | 'polaris' | 'titan' | 'lyra';
const shareStream = shared<{ url: string | null; provider?: StreamProvider; direct?: boolean }>(STREAM_BUDGET);

function boot(what: What, fresh = false) {
	return shareBoot(path(what), fresh, () => requestBoot(what));
}

async function requestBoot(what: What): Promise<Result<Boot>> {
	const key = path(what);
	const params = new URLSearchParams({ type: what.type, id: String(what.id), source: '0', provider: '', shell: '1' });
	if (what.type === 'tv') {
		params.set('season', String(what.season));
		params.set('episode', String(what.episode));
	}
	const value = await ask<Boot>(`${BASE}/api/boot/${key}?${params}`, 10_000);
	if (typeof value === 'string') return value;
	const meta = value.meta;
	return meta?.unreleased || meta?.playbackToken || orionUrl(value) ? value : 'no answer';
}

function orionUrl(boot: Boot): string | undefined {
	const streams = boot.meta?.orionStreams;
	return Array.isArray(streams) ? streams.find(stream => typeof stream?.url === 'string' && stream.url.trim())?.url : undefined;
}

/** True if the address answers with a playlist (an episode not out yet answers with nothing). */
async function isPlaylist(url: string, headers: Record<string, string> = VIDRIFT_HEADERS): Promise<boolean> {
	try {
		const response = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
		if (!response.ok) return false;
		return (await response.text()).startsWith('#EXTM3U');
	} catch {
		return false;
	}
}

const hlsAddress = (url: string) => /\.m3u8(?:[?#]|$)/i.test(url) || (!/\.(?:mp4|m4v|webm|mkv|mov|avi|ts)(?:[?#]|$)/i.test(url) && /\/(?:master|index|playlist)(?:[-_.][^/?#]*)?(?:[?#]|$)/i.test(url));

/** A direct video file (Rigel's MP4s): a range request answers as video. */
async function isDirectFile(url: string, rigel: boolean): Promise<boolean> {
	try {
		const response = await fetch(url, {
			headers: { ...(rigel ? RIGEL_HEADERS : VIDRIFT_HEADERS), Range: 'bytes=0-1023' },
			signal: AbortSignal.timeout(5000)
		});
		const type = (response.headers.get('content-type') ?? '').toLowerCase();
		const good = (response.status === 200 || response.status === 206) && /^(video\/|audio\/|application\/octet-stream)/.test(type);
		await response.body?.cancel().catch(() => {});
		return good;
	} catch {
		return false;
	}
}

/**
 * The lanes 7Movies' own player walks, for this copy. Its opening answer says where to start
 * (provider remembered or hinted), whether Rigel's MP4s lead or trail, whether Polaris is in the
 * list, and which lanes are sitting out. Rigel and Polaris came after Catalog's last layout: without
 * them, a title only they have (Memories, 2026-12-29) got a 502 from the old lanes and showed
 * "no answer".
 */
function providerLanes(meta: NonNullable<Boot['meta']>, kind: VidriftKind): string[] {
	const off = new Set(Array.isArray(meta.off) ? meta.off.map(String) : []);
	const lanes: string[] = [];
	const add = (name?: string | null) => {
		if (!name || lanes.includes(name)) return;
		if (kind === 'avc' && name === 'orion') return;
		if (off.has(name) && name !== meta.provider) return;
		lanes.push(name);
	};
	if (kind === 'hevc') {
		add(meta.provider);
		add(meta.hint);
		if (meta.rigel === 2) add('rigel');
		if (meta.nxFirst && !meta.provider) add('polaris');
		add('orion');
		add(meta.nx ? 'polaris' : '');
		add('titan');
		add('atlas');
		add('rigel');
		add('polaris');
		add('lyra');
	} else {
		if (meta.rigel === 2) add('rigel');
		if (meta.nxFirst && !meta.provider) add('polaris');
		add(meta.provider);
		add(meta.hint);
		if (meta.nx) add('polaris');
		add('titan');
		add('atlas');
		add('rigel');
		add('polaris');
		add('lyra');
	}
	return lanes;
}

const isRigelStream = (stream: { type?: string }, url: string, lane?: string) =>
	lane === 'rigel' || stream.type === 'mp4' || /(^|\.)bcdnt\.hakunaymatata\.com$/i.test((() => { try { return new URL(url).hostname; } catch { return ''; } })());

/**
 * The playlist address for a 7Movies copy, checked to answer. Null when 7Movies has nothing
 * for it right now. Kept 20 minutes (the video server's own links last days).
 */
export async function vidriftPlayback(shareKey: string, fresh = false): Promise<{ url: string; provider?: StreamProvider; direct?: boolean } | null> {
	const result = await lookUp(shareKey, fresh);
	if (typeof result === 'string' || !result.url) return null;
	return { url: result.url, provider: result.provider, direct: result.direct };
}

export async function vidriftStream(shareKey: string, fresh = false): Promise<string | null> {
	return (await vidriftPlayback(shareKey, fresh))?.url ?? null;
}

function lookUp(shareKey: string, fresh = false) {
	return shareStream(shareKey, fresh, () => requestStream(shareKey, fresh));
}

type StreamInfo = { url?: string; proxyUrl?: string; name?: string; type?: string; direct?: boolean };
type SourceAnswer = {
	success?: boolean;
	provider?: string;
	fellBack?: boolean;
	streams?: StreamInfo[];
};

/** English (or an unlabelled stream) before other named language tracks. */
function streamRank(stream: { name?: string }): number {
	const name = (stream.name ?? '').trim().toLowerCase();
	if (!name || /^(original|default|multi|dual)$/.test(name)) return 1;
	if (name === 'english' || name === 'eng') return 0;
	return 2;
}

/** One listed stream, if it plays: its address and state of trust. */
async function usableStream(stream: StreamInfo, lane: string | undefined): Promise<{ url: string; provider?: StreamProvider; direct: boolean } | null> {
	let candidate: string;
	try {
		candidate = new URL((stream.proxyUrl || stream.url)!, BASE).href;
	} catch {
		return null;
	}
	const rigel = isRigelStream(stream, candidate, lane);
	const hint = (stream.type ?? '').toLowerCase();
	const direct = hint === 'mp4' || (hint !== 'hls' && !hlsAddress(candidate));
	const headers = rigel ? RIGEL_HEADERS : VIDRIFT_HEADERS;
	trustVideoHost(candidate, rigel ? 'rigel' : 'vidrift');
	if (direct) {
		if (!(await isDirectFile(candidate, rigel))) return null;
		const provider = (lane === 'rigel' || rigel ? 'rigel' : lane) as StreamProvider | undefined;
		return { url: candidate, provider, direct: true };
	}
	if (!(await isPlaylist(candidate, headers))) return null;
	return { url: candidate, provider: (lane as StreamProvider) || undefined, direct: false };
}

async function playableStream(what: What & { kind: VidriftKind }, token: string, meta: NonNullable<Boot['meta']>, remaining: () => number, lanesWanted?: string[]): Promise<{ url: string | null; provider?: StreamProvider; direct?: boolean } | Failure> {
	const lanes = (lanesWanted ?? providerLanes(meta, what.kind)).filter((name) => name !== 'orion' && name !== 'bigbang');
	let failure: Failure | null = null;
	let responded = false;
	for (const lane of lanes) {
		const left = remaining();
		if (left <= 500) break;
		const params = new URLSearchParams({ token, provider: lane, parent: BASE, nofallback: '1', hevc: '0' });
		const answer = await ask<SourceAnswer>(`${BASE}/api/source/${path(what)}?${params}`, Math.min(6000, left), Date.now() + Math.min(6000, left));
		if (typeof answer === 'string') {
			if (answer === 'refused' || answer === 'rate limited') return answer;
			failure ??= answer;
			continue;
		}
		if (typeof answer.success !== 'boolean' || (answer.success && !Array.isArray(answer.streams))) continue;
		responded = true;
		if (!answer.success || !answer.streams?.length) continue;
		const streams = answer.streams
			.filter((s): s is StreamInfo => Boolean(s && (s.proxyUrl || s.url)))
			.sort((a, b) => streamRank(a) - streamRank(b));
		for (const stream of streams) {
			const found = await usableStream(stream, lane);
			if (found) return { url: found.url, provider: found.provider ?? (lane as StreamProvider), direct: found.direct };
		}
	}
	// Last resort: let 7Movies' server pick whichever provider it likes (it may know a new lane).
	const left = remaining();
	if (left > 800 && !responded && !lanesWanted) {
		const params = new URLSearchParams({ token, provider: '', hevc: '0' });
		const answer = await ask<SourceAnswer>(`${BASE}/api/source/${path(what)}?${params}`, Math.min(6000, left), Date.now() + Math.min(6000, left));
		if (typeof answer === 'string') return failure ?? answer;
		if (answer.success && Array.isArray(answer.streams)) {
			responded = true;
			for (const stream of [...answer.streams].sort((a, b) => streamRank(a) - streamRank(b))) {
				if (!stream?.proxyUrl && !stream?.url) continue;
				const found = await usableStream(stream, answer.provider || undefined);
				if (found) return { url: found.url, provider: found.provider, direct: found.direct };
			}
		}
	}
	return responded ? { url: null } : (failure ?? 'no answer');
}

async function requestStream(shareKey: string, fresh: boolean): Promise<Result<{ url: string | null; provider?: StreamProvider; direct?: boolean }>> {
	const started = Date.now();
	const what = parseVidriftShareKey(shareKey);
	if (!what) return { url: null };
	const opening = await boot(what, fresh);
	if (typeof opening === 'string') return opening;
	const meta = opening.meta;
	if (!meta) return 'no answer';
	let url = '';
	let provider: StreamProvider | undefined;
	let direct = false;
	let checked = false;
	if (what.kind === 'hevc') {
		const orion = orionUrl(opening);
		if (orion) {
			url = new URL(orion, BASE).href;
			provider = 'orion';
			if (await isPlaylist(url)) {
				noteHevcBroken(what, false);
				checked = true;
			} else {
				url = '';
				provider = undefined;
			}
		}
	} else {
		// When 7Movies' opening answer puts Rigel first (meta.rigel === 2), follow it before BigBang:
		// BigBang's first CDN mirror can trickle at 2-4 Mbps against a 5-6 Mbps 1080p stream, while
		// Rigel's direct MP4 is fast (South Park, 2026-12-29, reports #374/#375).
		let rigelTried = false;
		if (meta.rigel === 2 && meta.playbackToken) {
			rigelTried = true;
			const leading = await playableStream(what, meta.playbackToken, meta, () => STREAM_BUDGET - 1200 - (Date.now() - started), ['rigel']);
			if (typeof leading !== 'string' && leading?.url) {
				url = leading.url;
				provider = leading.provider;
				direct = Boolean(leading.direct);
				checked = true;
			}
		}
		// BigBang is the ordinary H.264 stream. Atlas wraps its TS in a PNG `tsDa` chunk and leaves
		// many pieces as 72-byte WebP placeholders; HLS.js can't parse either.
		if (!url) {
			for (const candidate of [meta.bigbangUrl, meta.bigbangFallback]) {
				if (!candidate) continue;
				const full = new URL(candidate, BASE).href;
				trustVideoHost(full, 'vidrift');
				if (await isPlaylist(full)) {
					url = full;
					provider = 'bigbang';
					checked = true;
					break;
				}
			}
		}
		if (!url && meta.playbackToken) {
			const lanes = rigelTried ? providerLanes(meta, what.kind).filter((name) => name !== 'rigel') : undefined;
			const found = await playableStream(what, meta.playbackToken, meta, () => STREAM_BUDGET - 1200 - (Date.now() - started), lanes);
			if (typeof found === 'string') return found;
			if (found?.url) {
				url = found.url;
				provider = found.provider;
				direct = Boolean(found.direct);
				checked = true;
			}
		}
	}
	if (!url) {
		if (what.kind === 'hevc') {
			noteHevcBroken(what, true);
			const fallback = await lookUp(vidriftShareKey(what, 'avc'), fresh);
			if (typeof fallback !== 'string' && fallback.url) return fallback;
		}
		return { url: null };
	}
	// Rigel's direct MP4s are fetched with no Referer; the other servers mostly take the player's
	// headers (or the relay's). Trust what was verified so the relay knows whom it is asking.
	const rigel = provider === 'rigel';
	trustVideoHost(url, rigel ? 'rigel' : 'vidrift');
	if (!checked && !(await isPlaylist(url, rigel ? RIGEL_HEADERS : VIDRIFT_HEADERS))) return 'no answer';
	noteSourceAnswer('7Movies', what, true);
	return { url, provider, direct };
}

/**
 * Whether 7Movies has a film or episode at all (for the Watch button's check). Its opening
 * answer listing an Orion playlist is checked first (a dead one no longer counts as a yes).
 * Then BigBang, then the /api/source lanes in the site's own order - Rigel and Polaris first when
 * the opening answer says to (Memories, 2026-12-29: only Rigel had it; the old fixed list never
 * asked Rigel and showed "no answer").
 */
export async function checkVidrift(what: Omit<What, 'season' | 'episode'> & { season?: number; episode?: number }): Promise<'yes' | 'no' | 'refused' | 'rate limited' | 'unconfirmed' | 'no answer'> {
	const full = { season: 0, episode: 0, ...what };
	const started = Date.now();
	const opening = await boot(full);
	if (typeof opening === 'string') {
		noteSourceAnswer('7Movies', full, 'unsure');
		if (opening === 'refused' || opening === 'rate limited') return opening;
		return 'no answer';
	}
	if (opening.meta?.unreleased) return 'no';
	const orion = orionUrl(opening);
	if (orion) {
		const ok = await isPlaylist(new URL(orion, BASE).href);
		noteHevcBroken(full, !ok);
		if (ok) {
			noteSourceAnswer('7Movies', full, true);
			return 'yes';
		}
	}
	const meta = opening.meta;
	if (!meta) return 'no answer';
	// 7Movies' boot answer already carries its BigBang H.264 streams (and which
	// languages exist), so check those before touching the separate /api/source route.
	for (const candidate of [meta.bigbangUrl, meta.bigbangFallback]) {
		if (!candidate) continue;
		try {
			const fullUrl = new URL(candidate, BASE).href;
			trustVideoHost(fullUrl, 'vidrift');
			if (await isPlaylist(fullUrl)) {
				noteSourceAnswer('7Movies', full, true);
				return 'yes';
			}
		} catch {}
	}
	if (!meta.playbackToken) return 'no';
	// Ask the H.264 lanes in the site's order. Rigel (when the server puts it first) and Polaris
	// answer quickly; the old lanes may 502 one by one. Keep trying while there's budget, but
	// don't spend the whole 110 s on lanes that are down.
	const lanes = providerLanes(meta, 'avc').filter((name) => name !== 'orion' && name !== 'bigbang').slice(0, 5);
	let failure: Failure | null = null;
	let responded = false;
	let failedLane = false;
	let sawStreams = false;
	for (const lane of lanes) {
		const left = CHECK_BUDGET - (Date.now() - started);
		if (left < 1000 || Date.now() - started > 28_000) break;
		const params = new URLSearchParams({ token: meta.playbackToken, provider: lane, parent: BASE, nofallback: '1', hevc: '0' });
		const answer = await ask<SourceAnswer>(`${BASE}/api/source/${path(full)}?${params}`, Math.min(7000, left), Date.now() + Math.min(20_000, left));
		if (typeof answer === 'string') {
			failure ??= answer;
			failedLane = true;
			if (answer === 'refused' || answer === 'rate limited') break;
			continue;
		}
		if (typeof answer.success !== 'boolean' || (answer.success && !Array.isArray(answer.streams))) continue;
		responded = true;
		if (!answer.success || !answer.streams?.length) continue;
		const streams = answer.streams
			.filter((s): s is StreamInfo => Boolean(s && (s.proxyUrl || s.url)))
			.sort((a, b) => streamRank(a) - streamRank(b));
		for (const stream of streams) {
			sawStreams = true;
			const found = await usableStream(stream, lane);
			if (found) {
				noteSourceAnswer('7Movies', full, true);
				return 'yes';
			}
		}
	}
	if (responded && !failedLane) {
		noteSourceAnswer('7Movies', full, false);
		return 'no';
	}
	noteSourceAnswer('7Movies', full, 'unsure');
	if (failure === 'refused' || failure === 'rate limited') return failure;
	return sawStreams || failure === 'server error' ? 'unconfirmed' : 'no answer';
}
