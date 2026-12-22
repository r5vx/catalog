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
import { sourceFetch } from '../siteRefusals';

const BASE = 'https://embed.vidrift.net';
const PLAYER = `${BASE}/embed2/play`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const MINUTE = 60 * 1000;

/** What vidrift's servers expect to be asked with. */
export const VIDRIFT_HEADERS = { 'User-Agent': UA, Referer: PLAYER, Origin: BASE };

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

type Failure = 'refused' | 'no answer';
type Result<T> = T | Failure;

async function ask<T>(url: string, timeout = 15000): Promise<Result<T>> {
	try {
		const response = await sourceFetch('7Movies', url, { headers: VIDRIFT_HEADERS, timeout });
		if (response.status === 403 || response.status === 429) return 'refused';
		if (!response.ok) return 'no answer';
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
				const ttl = value === 'no answer' ? 30_000 : value === 'refused' ? MINUTE : 20 * MINUTE;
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
	};
};

const shareBoot = shared<Boot>(12000);
const STREAM_BUDGET = 16_000;
type StreamProvider = 'bigbang' | 'atlas' | 'orion';
const shareStream = shared<{ url: string | null; provider?: StreamProvider }>(STREAM_BUDGET);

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
	const value = await ask<Boot>(`${BASE}/api/boot/${key}?${params}`);
	if (typeof value === 'string') return value;
	const meta = value.meta;
	return meta?.unreleased || meta?.playbackToken || orionUrl(value) ? value : 'no answer';
}

function orionUrl(boot: Boot): string | undefined {
	const streams = boot.meta?.orionStreams;
	return Array.isArray(streams) ? streams.find(stream => typeof stream?.url === 'string' && stream.url.trim())?.url : undefined;
}

/** True if the address answers with a playlist (an episode not out yet answers with nothing). */
async function isPlaylist(url: string): Promise<boolean> {
	try {
		const response = await fetch(url, { headers: VIDRIFT_HEADERS, signal: AbortSignal.timeout(5000) });
		if (!response.ok) return false;
		return (await response.text()).startsWith('#EXTM3U');
	} catch {
		return false;
	}
}

/**
 * The playlist address for a 7Movies copy, checked to answer. Null when 7Movies has nothing
 * for it right now. Kept 20 minutes (the video server's own links last days).
 */
export async function vidriftPlayback(shareKey: string, fresh = false): Promise<{ url: string; provider?: StreamProvider } | null> {
	const result = await lookUp(shareKey, fresh);
	if (typeof result === 'string' || !result.url) return null;
	return { url: result.url, provider: result.provider };
}

export async function vidriftStream(shareKey: string, fresh = false): Promise<string | null> {
	return (await vidriftPlayback(shareKey, fresh))?.url ?? null;
}

function lookUp(shareKey: string, fresh = false) {
	return shareStream(shareKey, fresh, () => requestStream(shareKey, fresh));
}

type SourceAnswer = {
	success?: boolean;
	provider?: string;
	fellBack?: boolean;
	streams?: { url?: string; proxyUrl?: string; name?: string; type?: string }[];
};

/** Provider lanes 7Movies' own player walks. BigBang and Orion come from the boot answer; Polaris and the rest from /api/source. */
const SOURCE_PROVIDERS = ['polaris', 'vela', 'titan', 'atlas', 'lyra'];

/** English (or an unlabelled stream) before other named language tracks. */
function streamRank(stream: { name?: string }): number {
	const name = (stream.name ?? '').trim().toLowerCase();
	if (!name || /^(original|default|multi|dual)$/.test(name)) return 1;
	if (name === 'english' || name === 'eng') return 0;
	return 2;
}

async function playableStream(what: What, token: string, meta: NonNullable<Boot['meta']>, remaining: () => number): Promise<{ url: string | null; provider?: StreamProvider } | Failure> {
	const off = new Set(Array.isArray(meta.off) ? meta.off.map(String) : []);
	// The boot's hint/provider is where 7Movies' probe found it; Polaris is its reliable H.264 lane
	// (Lyra's streams have been returning 404 for whole catalogues). Ask each lane without its own
	// server-side fallback so a miss is a real miss, and check every stream it lists, not just one.
	const lanes = [...new Set([meta.provider, meta.hint, ...SOURCE_PROVIDERS]
		.filter((name): name is string => typeof name === 'string' && Boolean(name) && name !== 'orion' && name !== 'bigbang' && !off.has(name)))];
	let failure: Failure | null = null;
	let responded = false;
	for (const lane of lanes) {
		const left = remaining();
		if (left <= 500) break;
		const params = new URLSearchParams({ token, provider: lane, parent: BASE, nofallback: '1', hevc: '0' });
		const answer = await ask<SourceAnswer>(`${BASE}/api/source/${path(what)}?${params}`, Math.min(5000, left));
		if (typeof answer === 'string') {
			if (answer === 'refused') failure = answer;
			else failure ??= answer;
			continue;
		}
		if (typeof answer.success !== 'boolean' || (answer.success && !Array.isArray(answer.streams))) continue;
		responded = true;
		if (!answer.success || !answer.streams?.length) continue;
		const streams = answer.streams
			.filter((s): s is { url?: string; proxyUrl?: string; name?: string; type?: string } => Boolean(s && (s.proxyUrl || s.url)))
			.sort((a, b) => streamRank(a) - streamRank(b));
		for (const stream of streams) {
			let candidate: string;
			try {
				candidate = new URL((stream.proxyUrl || stream.url)!, BASE).href;
			} catch {
				continue;
			}
			trustVideoHost(candidate, 'vidrift');
			if (await isPlaylist(candidate)) {
				return { url: candidate, provider: (answer.provider as StreamProvider) || (lane as StreamProvider) };
			}
		}
	}
	// Last resort: let 7Movies' server pick whichever provider it likes (it may know a new lane).
	const left = remaining();
	if (left > 800 && !responded) {
		const params = new URLSearchParams({ token, provider: '', hevc: '0' });
		const answer = await ask<SourceAnswer>(`${BASE}/api/source/${path(what)}?${params}`, Math.min(5000, left));
		if (typeof answer === 'string') return failure ?? answer;
		if (answer.success && Array.isArray(answer.streams)) {
			responded = true;
			for (const stream of [...answer.streams].sort((a, b) => streamRank(a) - streamRank(b))) {
				if (!stream?.proxyUrl && !stream?.url) continue;
				let candidate: string;
				try {
					candidate = new URL((stream.proxyUrl || stream.url)!, BASE).href;
				} catch {
					continue;
				}
				trustVideoHost(candidate, 'vidrift');
				if (await isPlaylist(candidate)) return { url: candidate, provider: (answer.provider as StreamProvider) || undefined };
			}
		}
	}
	return responded ? { url: null } : (failure ?? 'no answer');
}

async function requestStream(shareKey: string, fresh: boolean): Promise<Result<{ url: string | null; provider?: StreamProvider }>> {
	const started = Date.now();
	const what = parseVidriftShareKey(shareKey);
	if (!what) return { url: null };
	const opening = await boot(what, fresh);
	if (typeof opening === 'string') return opening;
	const meta = opening.meta;
	if (!meta) return 'no answer';
	let url = '';
	let provider: StreamProvider | undefined;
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
		// BigBang is the ordinary H.264 stream. Atlas wraps its TS in a PNG `tsDa` chunk and leaves
		// many pieces as 72-byte WebP placeholders; HLS.js can't parse either.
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
		if (!url && meta.playbackToken) {
			const found = await playableStream(what, meta.playbackToken, meta, () => STREAM_BUDGET - 1200 - (Date.now() - started));
			if (typeof found === 'string') return found;
			if (found?.url) {
				url = found.url;
				provider = found.provider;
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
	// Its server (edge.reelvault.click for the H.264 copies, api.nexora728.top for Polaris) may now be fetched through the relay.
	trustVideoHost(url, 'vidrift');
	if (!checked && !(await isPlaylist(url))) return 'no answer';
	noteSourceAnswer('7Movies', what, true);
	return { url, provider };
}

/**
 * Whether 7Movies has a film or episode at all (for the Watch button's check). Its opening
 * answer listing an Orion playlist is checked first (a dead one no longer counts as a yes).
 * Without a working Orion only the H.264 server can
 * say, and its lookup takes 6–15 s — the opening answer's token says nothing, every id gets one,
 * even made-up ones — so that's asked last, and the check as a whole has a time limit
 * (availability.ts). Before, both copies' links were fetched in turn, up to 15 s each step.
 */
export async function checkVidrift(what: Omit<What, 'season' | 'episode'> & { season?: number; episode?: number }): Promise<'yes' | 'no' | Failure> {
	const full = { season: 0, episode: 0, ...what };
	const started = Date.now();
	const opening = await boot(full);
	if (typeof opening === 'string') {
		noteSourceAnswer('7Movies', full, 'unsure');
		return opening;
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
	// Include the opening request in the check's total budget, even when
	// availability was the first caller and playback hasn't started yet.
	let timer: ReturnType<typeof setTimeout>;
	const deadline = new Promise<'no answer'>(resolve => {
		timer = setTimeout(() => resolve('no answer'), Math.max(0, STREAM_BUDGET - (Date.now() - started)));
	});
	const found = await Promise.race([lookUp(vidriftShareKey(full, 'avc')), deadline]).finally(() => clearTimeout(timer));
	if (typeof found === 'string') {
		noteSourceAnswer('7Movies', full, 'unsure');
		return found;
	}
	if (found.url) return 'yes';
	noteSourceAnswer('7Movies', full, false);
	return 'no';
}
