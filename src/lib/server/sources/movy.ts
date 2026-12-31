/**
 * Movy (www.movy.sc; moved from movy.sx in December 2026): films and TV that Showbox and 7Movies
 * may not have - old films especially (The She Beast, 2026-10-17). Asked by TMDB id, season and
 * episode, like 7Movies.
 *
 * Its lookups answer its own API (api.wecollege.net) with a seed and an encrypted payload
 * (decrypted below). It tries its servers in turn: a "yes" is quick (often under a second), a
 * "no" once all the servers with the original audio have failed (the other five only have dubs).
 * Answers are kept (a "yes" 40 minutes, the video server's links being short-lived; a "no" 6 hours),
 * and a lookup under way is shared - two TVs starting the same thing, or the Watch button and the
 * player, wait on the one.
 *
 * Its servers' copies of one film can be very different, and the first to answer isn't always the best
 * one (see "its servers" below).
 *
 * Its video server (sun2.warmsquare.top at the time) wants movy's address as Referer, so the video
 * comes through Catalog's relay (/api/watch/relay). Ordinary H.264 up to 1080p, 5 s pieces.
 */
import type { FileOption } from '../showbox';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { tmdbGet } from '../metadata/tmdb';
import { playlistFacts, playsFast, type PlaylistFacts } from '../playlistFacts';
import { trustVideoHost } from '../relayHosts';
import { noteSourceAnswer } from '../sourceAnswers';
import { noteNoAnswer } from '../noAnswer';
import { noteRateLimited, rateLimitedFor, retryAfterMs } from '../siteRefusals';

const SITE = 'https://www.movy.sc';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const MINUTE = 60 * 1000;
const API = 'https://api.wecollege.net';
const API_HEADERS = {
	'User-Agent': UA,
	Accept: '*/*',
	'Accept-Language': 'en-US,en;q=0.9',
	'sec-ch-ua': '"Chromium";v="140", "Not=A?Brand";v="24"',
	'sec-fetch-site': 'cross-site',
	'sec-fetch-mode': 'cors',
	'sec-fetch-dest': 'empty',
	Referer: `${SITE}/`
};
/** Its original-audio source servers (the dub-only ones are munich, berlin, paris, delhi and cancun). */
const API_SERVERS = ['miami', 'boise', 'nashville', 'chicago', 'vegas', 'reno', 'oakland', 'seattle', 'phoenix', 'portland', 'austin'];
/** How long one server's lookup may take; the first server to answer is enough to start playing. */
const SERVER_TIMEOUT = 12_000;

/** What movy's video server expects to be asked with. */
export const MOVY_HEADERS = { 'User-Agent': UA, Referer: `${SITE}/` };

/** A dubbed copy's language (its dub servers: Munich/Berlin German, Paris French, Delhi Hindi, Cancun Spanish). */
export type MovyDub = 'es' | 'fr' | 'de' | 'hi';
export const MOVY_DUB_NAMES: Record<MovyDub, string> = { es: 'Spanish', fr: 'French', de: 'German', hi: 'Hindi' };
const DUB_SERVERS: Record<MovyDub, string[]> = { de: ['munich', 'berlin'], fr: ['paris'], hi: ['delhi'], es: ['cancun'] };

/** `server`: that one of its servers' copy ("oakland"). Without it, the best one known, else the first to answer. */
type What = { type: 'tv' | 'movie'; id: number; season: number; episode: number; dub?: MovyDub; server?: string };

/** A Movy copy's share key: `movy:<tv|movie>:<TMDB id>:<season>:<episode>[:<dub language>|:@<server>]`. */
export function movyShareKey(what: What): string {
	return `movy:${what.type}:${what.id}:${what.season}:${what.episode}${what.dub ? `:${what.dub}` : what.server ? `:@${what.server}` : ''}`;
}

export function parseMovyShareKey(shareKey: string): What | null {
	const m = shareKey.match(/^movy:(tv|movie):(\d+):(\d+):(\d+)(?::(es|fr|de|hi)|:@([a-z]{2,20}))?$/);
	if (!m) return null;
	return { type: m[1] as 'tv' | 'movie', id: Number(m[2]), season: Number(m[3]), episode: Number(m[4]), ...(m[5] ? { dub: m[5] as MovyDub } : {}), ...(m[6] ? { server: m[6] } : {}) };
}

/** Movy's copy of a film or episode (fid -5). Listed after the other sources' copies. */
export function movyCopy(what: What): FileOption {
	return { fid: -5, quality: 'HD', name: 'Movy', size: '', source: 'Movy', shareKey: movyShareKey(what) };
}

/** Movy's dubbed copy in a profile's audio language (fid -9): listed first for that profile (audioLanguage.ts). */
export function movyDubCopy(what: What, dub: MovyDub): FileOption {
	const language = MOVY_DUB_NAMES[dub];
	return { fid: -9, quality: 'HD', name: `Movy · ${language}`, size: '', source: 'Movy', audio: language, shareKey: movyShareKey({ ...what, dub }) };
}

/* ------------------------------------------------ its API */

/*
 * Since December 2026 the sources answer as a base64url stream encrypted with a key derived from
 * the per-lookup seed and the TMDB id (the page's own code does the same; the first four bytes
 * after decrypting are "mvm1"). Seed and payload are asked as the browser asks them: Cloudflare
 * refuses the API unless the request looks like the site's fetch.
 */
const D = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174];
const MAGIC = [109, 118, 109, 49];
const mix = (value: number) => {
	value >>>= 0;
	value ^= value >>> 16;
	value = Math.imul(value, 0x85ebca6b) >>> 0;
	value ^= value >>> 13;
	value = Math.imul(value, 0xc2b2ae35) >>> 0;
	return (value ^= value >>> 16) >>> 0;
};
const rotl = (value: number, by: number) => {
	by &= 31;
	value >>>= 0;
	return by === 0 ? value : ((value << by) | (value >>> (32 - by))) >>> 0;
};

/** The stream cipher's state for a seed and TMDB id. */
function movyState(seed: string, mediaId: number) {
	const S: number[] = new Array(61);
	let fnv = 0x811c9dc5;
	for (let i = 0; i < seed.length; i++) fnv = Math.imul(fnv ^ seed.charCodeAt(i), 0x1000193) >>> 0;
	fnv = mix(fnv);
	let n = mix(fnv ^ mix((mediaId >>> 0) ^ 0x9e3779b9)) >>> 0;
	for (let i = 0; i < 8; i++) {
		const at = n % 61;
		n = rotl((n + 0x9e3779b9) >>> 0, 7 + (7 & i));
		S[at] = (n ^ mix(n)) >>> 0;
		n = mix((n + at) >>> 0);
	}
	return { S, acc: mix(0xa5a5a5a5 ^ n) >>> 0 };
}

function movyStep(state: { S: number[]; acc: number }, index: number): number {
	const l = state.acc;
	const at = l % 61;
	const present = 0 - Number(at in state.S);
	const r = state.S[at] >>> 0;
	const c = Math.imul(0x9e3779b9, index + 1) >>> 0;
	const b = (((l ^ (r ^ c)) >>> 0) | ((l & (r ^ c) & present) >>> 0)) >>> 0;
	let next = (rotl((b + l) >>> 0, 31 & at) ^ rotl(l, 31 & Math.imul(at, 7))) >>> 0;
	next = mix((next + 0x9e3779b9) >>> 0);
	state.acc = next;
	state.S[at] = next >>> 0;
	return next >>> 0;
}

/** The JSON inside a Movy sources answer. Throws if it isn't this seed's payload. */
export function decryptMovy(text: string, seed: string, mediaId: number): string {
	const b64 = text.trim().replace(/-/g, '+').replace(/_/g, '/').padEnd(4 * Math.ceil(text.trim().length / 4), '=');
	const bytes = new Uint8Array(Buffer.from(b64, 'base64'));
	const state = movyState(seed, mediaId);
	const out = new Uint8Array(bytes.length);
	let index = 0;
	for (let at = 0; at < bytes.length; ) {
		const a = movyStep(state, index++);
		out[at++] = a & 255;
		if (at < bytes.length) out[at++] = (a >>> 8) & 255;
		if (at < bytes.length) out[at++] = (a >>> 16) & 255;
		if (at < bytes.length) out[at++] = (a >>> 24) & 255;
	}
	for (let i = 0; i < bytes.length; i++) out[i] ^= bytes[i];
	for (let i = 0; i < MAGIC.length; i++) if (out[i] !== MAGIC[i]) throw new Error('Movy payload could not be decrypted');
	return new TextDecoder().decode(out.subarray(MAGIC.length));
}

const seeds = new Map<number, { seed: string; until: number }>();
const seedAsking = new Map<number, Promise<string | null>>();

async function movySeed(mediaId: number, signal?: AbortSignal, fresh = false): Promise<string | null> {
	if (rateLimitedFor('Movy') > 0) return null;
	const kept = seeds.get(mediaId);
	if (!fresh && kept && kept.until > Date.now()) return kept.seed;
	if (!fresh) {
		const asking = seedAsking.get(mediaId);
		if (asking) return asking;
	}
	const work = (async () => {
		try {
			const res = await fetch(`${API}/seed?mediaId=${mediaId}`, {
				headers: API_HEADERS,
				signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000)
			});
			if (res.status === 429) {
				noteRateLimited('Movy', retryAfterMs(res));
				return null;
			}
			if (!res.ok) {
				await res.body?.cancel().catch(() => {});
				return null;
			}
			const data = (await res.json()) as { seed?: unknown; ttlMs?: unknown };
			if (typeof data?.seed !== 'string' || !data.seed) return null;
			const ttl = typeof data.ttlMs === 'number' && data.ttlMs > 0 ? data.ttlMs : 30_000;
			seeds.set(mediaId, { seed: data.seed, until: Date.now() + Math.max(1000, ttl - 5000) });
			return data.seed;
		} catch {
			return null;
		}
	})();
	seedAsking.set(mediaId, work);
	try {
		return await work;
	} finally {
		if (seedAsking.get(mediaId) === work) seedAsking.delete(mediaId);
	}
}

type Extra = { title?: string; year?: string; imdb?: string; original?: string; totalSeasons?: string };
type Source = { quality?: string; url?: string };

const qualityHeight = (quality: string) => {
	const m = /(\d{3,4})\s*p/i.exec(quality);
	if (m) return Number(m[1]);
	if (/4k|uhd/i.test(quality)) return 2160;
	return 0;
};

/** One server's best URL: HLS first (adapts quality), then the highest quality named. */
function pickSource(list: Source[], server: string): string | null {
	let usable = list.filter((s): s is { quality?: string; url: string } => typeof s?.url === 'string' && /^https?:\/\//i.test(s.url));
	if (server === 'austin') usable = usable.filter((s) => (s.quality ?? '') === 'English');
	if (server === 'delhi') usable = usable.filter((s) => (s.quality ?? '') === 'Hindi');
	if (!usable.length) return null;
	const hls = usable.filter((s) => /\.m3u8(?:[?#]|$)/i.test(s.url));
	const pool = hls.length ? hls : usable;
	return [...pool].sort((a, b) => qualityHeight(b.quality ?? '') - qualityHeight(a.quality ?? ''))[0].url;
}

type OneAnswer = { server: string; state: 'yes'; url: string } | { server: string; state: 'no' | 'failed' | 'limited' | 'seed' };

async function askOne(server: string, what: What, seed: string, signal?: AbortSignal, extra?: Extra): Promise<OneAnswer> {
	const params = new URLSearchParams();
	// (The page sends the title already encoded and lets its fetch encode it again.)
	if (extra?.title) params.set('title', encodeURIComponent(extra.title));
	params.set('mediaType', what.type === 'movie' ? 'movie' : 'tv');
	if (extra?.year) params.set('year', extra.year);
	if (what.type === 'tv') {
		params.set('seasonId', String(what.season));
		params.set('episodeId', String(what.episode));
		if (extra?.totalSeasons) params.set('totalSeasons', extra.totalSeasons);
	}
	params.set('tmdbId', String(what.id));
	if (extra?.imdb) params.set('imdbId', extra.imdb);
	const original = extra?.original;
	if (original && original !== extra?.title && ['chicago', 'nashville', 'berlin'].includes(server)) params.set('altTitle', encodeURIComponent(original));
	if (server === 'munich') params.set('language', 'german');
	params.set('seed', seed);
	try {
		const res = await fetch(`${API}/${server}/sources?${params}`, {
			headers: API_HEADERS,
			signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(SERVER_TIMEOUT)]) : AbortSignal.timeout(SERVER_TIMEOUT)
		});
		const text = await res.text();
		if (res.status === 429) {
			noteRateLimited('Movy', retryAfterMs(res));
			return { server, state: 'limited' };
		}
		if (res.status === 401) return { server, state: 'seed' };
		if (res.status === 200) {
			let body = text.trim();
			if (!body.startsWith('{')) body = decryptMovy(body, seed, what.id);
			const data = JSON.parse(body) as { sources?: Source[] };
			const url = pickSource(Array.isArray(data?.sources) ? data.sources : [], server);
			return url ? { server, state: 'yes', url } : { server, state: 'no' };
		}
		// Movy's servers say "not here" with HTTP 500 and a JSON error; an HTML page or a
		// gateway error is a failure to answer, never a "no".
		if (res.status === 500 && text.trimStart().startsWith('{')) return { server, state: 'no' };
		if (res.status === 404 || res.status === 400) return { server, state: 'no' };
		return { server, state: 'failed' };
	} catch {
		return { server, state: 'failed' };
	}
}

type AskSummary = { found: { server: string; url: string }[]; no: number; failed: number; limited: boolean; seedFailed: boolean };

/** Asks several of Movy's servers at once; `first` settles with the first copy found (or null once all have answered). */
function askServers(what: What, servers: string[], signal?: AbortSignal, extra?: Extra) {
	let settleFirst: (found: { server: string; url: string } | null) => void = () => {};
	const first = new Promise<{ server: string; url: string } | null>((resolve) => (settleFirst = resolve));
	let firstAnswered = false;
	const all = (async (): Promise<AskSummary> => {
		const summary: AskSummary = { found: [], no: 0, failed: 0, limited: false, seedFailed: false };
		if (rateLimitedFor('Movy') > 0) {
			summary.limited = true;
			if (!firstAnswered) {
				firstAnswered = true;
				settleFirst(null);
			}
			return summary;
		}
		const seed = await movySeed(what.id, signal);
		if (!seed) {
			if (rateLimitedFor('Movy') > 0) summary.limited = true;
			summary.seedFailed = true;
			summary.failed = servers.length;
			if (!firstAnswered) {
				firstAnswered = true;
				settleFirst(null);
			}
			return summary;
		}
		let refreshed: Promise<string | null> | null = null;
		const run = async (server: string, initial: string): Promise<OneAnswer> => {
			let answer = await askOne(server, what, initial, signal, extra);
			if (answer.state === 'seed') {
				refreshed ??= movySeed(what.id, signal, true);
				const fresh = await refreshed;
				if (fresh) answer = await askOne(server, what, fresh, signal, extra);
				else answer = { server, state: 'failed' };
			}
			return answer;
		};
		await Promise.all(
			servers.map(async (server) => {
				const answer = await run(server, seed!);
				if (answer.state === 'yes') {
					summary.found.push({ server, url: answer.url });
					if (!firstAnswered) {
						firstAnswered = true;
						settleFirst({ server, url: answer.url });
					}
				} else if (answer.state === 'no') summary.no++;
				else if (answer.state === 'limited') summary.limited = true;
				else summary.failed++;
			})
		);
		if (!firstAnswered) {
			firstAnswered = true;
			settleFirst(null);
		}
		summary.found.sort((a, b) => servers.indexOf(a.server) - servers.indexOf(b.server));
		return summary;
	})();
	// (Every caller reads `first`; attaching a handler keeps an early abort from looking unhandled.)
	void all.catch(() => {});
	return { first, all };
}

/* ------------------------------------------------ its servers */

/*
 * Movy has thirteen servers with the original sound, and its player stays on the first that answers.
 * Wildwood's first two had a copy 123 minutes long, the film being 130, while four others had the whole
 * one, three in 1080p (a friend's report, 2026-12-13). So once the first has answered, and is playing, the rest
 * are looked at in the same hidden page (electron/main.cjs, lookAtTheRest), and how long and how sharp
 * each copy is, is read from its playlist. The best is what Movy plays from then on: here, kept for a few
 * days, and in the player, which moves to it when the one playing is clearly worse (/api/watch/movy-servers).
 *
 * Only for something played, or about to be (a film's page open that only Movy has): a Watch button's
 * check stops at the first answer, as most titles have another source.
 */
type Found = { server: string; url: string };
type Served = PlaylistFacts & { server: string };
const SERVERS_KEPT = 3 * 24 * 60 * MINUTE;
const serversKey = (shareKey: string) => `movy-servers|${shareKey}`;
/** Those being looked at now, by the copy's share key. */
const looking = new Map<string, Promise<Served[]>>();
/** Which server's copy was last handed out for a share key without one. */
const handedOut = new Map<string, string>();

function keptServers(shareKey: string): Served[] | null {
	const kept = getOrderCache(serversKey(shareKey));
	return kept && Date.now() - kept.at < SERVERS_KEPT ? (kept.value as Served[]) : null;
}

/** How good a copy is, in Mbps: a smaller picture counts for less, one whose size isn't known for a little less. */
const worth = (copy: Served) => Math.min(copy.mbps, 10) * (copy.height >= 1000 ? 1 : copy.height >= 700 ? 0.6 : copy.height ? 0.25 : 0.85);

/**
 * The copies that are the whole thing: as long as TMDB says it is, or when none is (another cut, or TMDB
 * doesn't know), as long as most of them are. One minutes short is cut, or filmed in a cinema.
 */
function wholeOnes(copies: Served[], runtime: number): Served[] {
	const near = (length: number) => copies.filter((copy) => Math.abs(copy.minutes - length) <= Math.max(2, length * 0.035));
	const byTmdb = runtime ? near(runtime) : [];
	if (byTmdb.length) return byTmdb;
	const lengths = copies.map((copy) => copy.minutes).sort((a, b) => a - b);
	return near(lengths[Math.floor(lengths.length / 2)]);
}

/**
 * The best measured copy: full-length first, then height/bitrate. The fastest server is not preferred,
 * but a server that just sent a piece far slower than the copy needs (playsFast: 0.4 Mbps for a
 * 1080p copy) is passed over while another copy plays properly. HEVC only when there's nothing else.
 */
function bestOf(copies: Served[], first: string, runtime: number): Served | undefined {
	const usable = copies.filter(playsFast);
	const pool = usable.length ? usable : copies;
	const plain = pool.filter((copy) => !copy.hevc);
	const whole = wholeOnes(plain.length ? plain : pool, runtime);
	const best = [...whole].sort((a, b) => worth(b) - worth(a))[0];
	const started = whole.find((copy) => copy.server === first);
	return best ?? started;
}

async function runtimeOf(what: What): Promise<number> {
	if (what.type !== 'movie') return 0;
	return (await tmdbRuntime(what.id)) || 0;
}

/** TMDB's runtime, kept for six hours (the copy-length choice doesn't need it afresh). */
const runtimes = new Map<number, { at: number; minutes: number }>();
async function tmdbRuntime(id: number): Promise<number> {
	const kept = runtimes.get(id);
	if (kept && Date.now() - kept.at < 6 * 60 * MINUTE) return kept.minutes;
	try {
		const found = await tmdbGet<{ runtime?: number | null }>(`/movie/${id}`);
		const minutes = found?.runtime || 0;
		runtimes.set(id, { at: Date.now(), minutes });
		return minutes;
	} catch {
		return 0;
	}
}

const known = new Map<string, { at: number; url: string | null; server?: string }>();

/** A server's copy that had to be asked for again at once isn't playing: the next best goes before it. */
function putLast(shareKey: string, server: string): void {
	const copies = keptServers(shareKey);
	if (!copies || copies.length < 2 || copies[0].server !== server) return;
	saveOrderCache(serversKey(shareKey), [...copies.slice(1), copies[0]], Date.now());
}

/** Notes that the rest are being looked at, for `movyServers` to wait on. */
function lookingAt(shareKey: string, what: What, rest: Promise<Found[]>): Promise<Served[]> {
	const late = new Promise<Found[]>((done) => setTimeout(() => done([]), 60_000).unref?.());
	const work = Promise.race([rest, late]).then((all) => (all.length ? noteServers(shareKey, what, all) : [])).catch((): Served[] => []);
	looking.set(shareKey, work);
	void work.finally(() => setTimeout(() => looking.get(shareKey) === work && looking.delete(shareKey), 5000).unref?.());
	return work;
}

/** Looks at what each server that has it gave, keeps that, and makes the best the one Movy plays next time. */
async function noteServers(shareKey: string, what: What, found: Found[]): Promise<Served[]> {
	// (A server named twice counts once.) Its servers' pieces are sampled three at a time: Movy's
	// video server refuses too many downloads at once, and each sample is one piece (up to 256 KB),
	// for measuring how fast it really is.
	const queue = [...new Map(found.map((one) => [one.server, one])).values()];
	const served: Served[] = [];
	const sample = async () => {
		for (;;) {
			const one = queue.shift();
			if (!one) return;
			const { server, url } = one;
			trustVideoHost(url, 'movy');
			known.set(movyShareKey({ ...what, server }), { at: Date.now(), url, server });
			const facts = await playlistFacts(url, MOVY_HEADERS, { speed: true }).catch(() => null);
			if (facts?.minutes) served.push({ server, ...facts });
		}
	};
	await Promise.all(Array.from({ length: Math.min(3, queue.length) }, sample));
	const copies = served;
	if (!copies.length) return [];
	const best = bestOf(copies, found[0].server, await runtimeOf(what));
	const sorted = [...copies].sort((a, b) => Number(b === best) - Number(a === best) || Number(playsFast(b)) - Number(playsFast(a)) || worth(b) - worth(a));
	// A slow server sits after the ones that play properly. How fast it was this minute isn't kept
	// for days: the order is, so the next look's default is still the good one.
	saveOrderCache(serversKey(shareKey), sorted.map(({ speed: _speed, ...rest }) => rest), Date.now());
	const url = best && found.find((one) => one.server === best.server)?.url;
	if (best && url) known.set(shareKey, { at: Date.now(), url, server: best.server });
	return sorted;
}

export type MovyServers = {
	/** The server whose copy was started, and the best measured one (always chosen when different). */
	playing: string;
	better: string;
	/** The copies are of one length: moving between them keeps the place. */
	sameLength: boolean;
	copies: (FileOption & { mbps: number; minutes: number; height: number })[];
};

/**
 * Movy's copies of something, one a server, best first; waits for them to be looked at, when that's going
 * on. `address`: the playlist being played, to tell whose it is. `look`: they're looked at now if they
 * haven't been (its link came from a Watch button's check).
 */
export async function movyServers(shareKey: string, address = '', look = Boolean(address)): Promise<MovyServers | null> {
	const what = parseMovyShareKey(shareKey);
	if (!what || what.dub || what.server) return null;
	let copies = (await looking.get(shareKey)) ?? keptServers(shareKey);
	if (!copies && look) {
		const ask = askServers(what, API_SERVERS);
		copies = await lookingAt(shareKey, what, ask.all.then((summary) => summary.found));
	}
	if (!copies?.length) return null;
	const its = copies.find((copy) => known.get(movyShareKey({ ...what, server: copy.server }))?.url === address)?.server;
	const playing = its ?? handedOut.get(shareKey) ?? copies[0].server;
	const now = copies.find((copy) => copy.server === playing);
	// (Servers with the very same file: one of them is enough to pick from.)
	const seen = new Set<string>();
	const different = copies.filter((copy) => {
		const file = `${copy.height}|${copy.mbps}|${Math.round(copy.minutes)}`;
		return !seen.has(file) && seen.add(file);
	});
	return {
		playing,
		better: copies[0].server === playing ? '' : copies[0].server,
		sameLength: !now || Math.abs(now.minutes - copies[0].minutes) < 1,
		copies: different.map((copy) => ({
			fid: -500 - [...copy.server].reduce((n, letter) => (n * 31 + letter.charCodeAt(0)) % 9000, 7),
			quality: copy.height >= 1000 ? '1080p' : copy.height >= 700 ? '720p' : copy.height ? '480p' : 'HD',
			name: copy.server.replace(/^./, (letter) => letter.toUpperCase()), size: '', source: 'Movy', ...(copy.hevc ? { hevc: true } : {}),
			shareKey: movyShareKey({ ...what, server: copy.server }),
			mbps: copy.mbps, minutes: copy.minutes, height: copy.height
		}))
	};
}

/**
 * Lookups take turns, two at a time. Something about to play is "urgent": it goes to the front, and
 * if both places are taken by Watch-button checks, one of those makes way at once (it goes back in
 * line, so its title is still checked). Before, a film picked to play waited minutes behind the checks
 * of every title looked at on the way (The Narrow Margin, 2026-10-17: movy itself found it in 5 s).
 *
 * A Watch-button check also has a say (`Wanted`): `start` - still worth starting when its turn
 * comes (no other source has it yet, and its page is still open); `keep` - still worth
 * finishing (its page is still open). Called off otherwise, and nothing is kept about it.
 */
export type Wanted = { start: () => boolean; keep: () => boolean };
type Lookup = { urgent: boolean; wanted: Wanted; result: Promise<string | null>; controller?: AbortController };
type Turn = { lookup: Lookup; go: () => void };

const ALWAYS: Wanted = { start: () => true, keep: () => true };
const AT_ONCE = 2;
const asking = new Map<string, Lookup>();
const waiting: Turn[] = [];
const running = new Set<Lookup>();
const MADE_WAY = 'made way';

function nextTurns() {
	while (running.size < AT_ONCE && waiting.length) {
		const turn = waiting.shift()!;
		running.add(turn.lookup);
		turn.lookup.controller = new AbortController();
		turn.go();
	}
	// Something about to play is waiting: a running check makes way for each one.
	let urgentWaiting = waiting.filter((t) => t.lookup.urgent).length;
	for (const lookup of running) {
		if (!urgentWaiting) break;
		if (lookup.urgent || lookup.controller!.signal.aborted) continue;
		lookup.controller!.abort(MADE_WAY);
		urgentWaiting--;
	}
}

function takeTurn(lookup: Lookup): Promise<void> {
	return new Promise((go) => {
		if (lookup.urgent) waiting.unshift({ lookup, go });
		else waiting.push({ lookup, go });
		nextTurns();
	});
}

function done(lookup: Lookup) {
	running.delete(lookup);
	nextTurns();
}

/**
 * The video playlist for a Movy copy, or null when Movy hasn't got it (or didn't answer in
 * time - not kept then, so it's asked again next time). `wanted`: only for the Watch button's
 * check; without it, the lookup is for something about to play, and Movy's other servers are looked at
 * too, after the answer.
 */
export async function movyStream(shareKey: string, fresh = false, wanted?: Wanted): Promise<string | null> {
	const url = await found(shareKey, fresh, wanted);
	const server = known.get(shareKey)?.server;
	if (url && server) {
		if (handedOut.size > 300) handedOut.delete(handedOut.keys().next().value!);
		handedOut.set(shareKey, server);
	}
	return url;
}

/**
 * What a Movy copy's pieces are kept under on this computer (episodeDownloads.ts): with the server they
 * came from. Under Movy's name alone, one server's pieces were played into another's playlist.
 */
export function movyCopyName(shareKey: string): string {
	const what = parseMovyShareKey(shareKey);
	const server = handedOut.get(shareKey);
	return what && !what.dub && !what.server && server ? movyShareKey({ ...what, server }) : shareKey;
}

function found(shareKey: string, fresh: boolean, wanted: Wanted | undefined): Promise<string | null> {
	const what = parseMovyShareKey(shareKey);
	if (!what) return Promise.resolve(null);
	const kept = known.get(shareKey);
	if (kept && !fresh) {
		const age = Date.now() - kept.at;
		if (kept.url ? age < 40 * MINUTE : age < 6 * 60 * MINUTE) return Promise.resolve(kept.url);
	}
	if (kept?.server && fresh && Date.now() - kept.at < 30 * MINUTE) putLast(shareKey, kept.server);
	const under = asking.get(shareKey);
	if (under) {
		// About to play, and a check of the same thing is already on it: it becomes urgent.
		if (!wanted && !under.urgent) {
			under.urgent = true;
			under.wanted = ALWAYS;
			const at = waiting.findIndex((t) => t.lookup === under);
			if (at > 0) waiting.unshift(...waiting.splice(at, 1));
			nextTurns();
		}
		return under.result;
	}

	const lookup: Lookup = { urgent: !wanted, wanted: wanted ?? ALWAYS, result: Promise.resolve(null) };
	lookup.result = (async () => {
		try {
			for (;;) {
				await takeTurn(lookup);
				const controller = lookup.controller!;
				if (controller.signal.aborted || !lookup.wanted.start()) {
					done(lookup);
					if (controller.signal.reason === MADE_WAY) continue;
					return null;
				}
				const watch = setInterval(() => {
					if (!lookup.wanted.keep()) controller.abort('not wanted');
				}, 1000);
				let answer: string | null = null;
				try {
					answer = await lookUp(shareKey, what, controller.signal, lookup.urgent);
				} finally {
					clearInterval(watch);
					done(lookup);
				}
				// Made way for something about to play: back in line.
				if (controller.signal.aborted && controller.signal.reason === MADE_WAY) continue;
				return answer;
			}
		} finally {
			asking.delete(shareKey);
		}
	})();
	asking.set(shareKey, lookup);
	return lookup.result;
}

async function lookUp(shareKey: string, what: What, signal: AbortSignal, look: boolean): Promise<string | null> {
	const any = !what.dub && !what.server;
	// Movy asked us to wait: don't send another batch of lookups until the wait is over.
	if (rateLimitedFor('Movy') > 0) {
		if (any) noteNoAnswer('Movy');
		return null;
	}
	const best = any ? keptServers(shareKey)?.[0]?.server : undefined;
	const tryServers = what.server ? [what.server] : what.dub ? DUB_SERVERS[what.dub] : best ? [best] : API_SERVERS;
	// When only looking at the first answer (a Watch-button check), don't keep the other servers'
	// requests open once one has answered.
	const stopOthers = new AbortController();
	const askSignal = AbortSignal.any([signal, stopOthers.signal]);
	let servers = tryServers;
	let ask = askServers(what, servers, askSignal);
	let first = await ask.first;
	// (The best one the other day hasn't got it now: whichever has.)
	if (!first && best && !signal.aborted) {
		saveOrderCache(serversKey(shareKey), [], 0);
		servers = API_SERVERS;
		ask = askServers(what, servers, askSignal);
		first = await ask.first;
	}
	if (first) {
		if (!look) stopOthers.abort();
		trustVideoHost(first.url, 'movy');
		known.set(shareKey, { at: Date.now(), url: first.url, server: first.server });
		if (!what.dub) noteSourceAnswer('Movy', what, true);
		if (look && any) void lookingAt(shareKey, what, ask.all.then((summary) => summary.found));
		return first.url;
	}
	if (signal.aborted) return null;
	const summary = await ask.all;
	if (signal.aborted) return null;
	if (summary.limited) {
		// Rate limited: the site turned the question away, not that it hasn't got it. Show "no answer"
		// without striking the copies off for ten minutes (sourceAnswers.ts).
		if (any) noteNoAnswer('Movy');
		return null;
	}
	if (summary.seedFailed) {
		// Our request didn't even get a seed (offline, or blocked): not the site's answer.
		if (any) noteNoAnswer('Movy');
		return null;
	}
	const failed = summary.failed > 0;
	if (!failed && summary.no > 0) {
		// Every one of its servers answered "no": kept 6 hours, and its copies aren't listed for it
		// for a while (sourceAnswers.ts).
		known.set(shareKey, { at: Date.now(), url: null });
		if (any) noteSourceAnswer('Movy', what, false);
		return null;
	}
	// Some server timed out or failed part-way: not a "no", tried again after 10 minutes.
	if (any) {
		noteSourceAnswer('Movy', what, 'unsure');
		noteNoAnswer('Movy');
	}
	known.set(shareKey, { at: Date.now() - 6 * 60 * MINUTE + 10 * MINUTE, url: null });
	return null;
}

/** Whether Movy has a film or episode (the Watch button's check). */
export async function onMovy(what: Omit<What, 'season' | 'episode'> & { season?: number; episode?: number }, wanted: Wanted): Promise<boolean> {
	return Boolean(await movyStream(movyShareKey({ season: 0, episode: 0, ...what }), false, wanted));
}

/**
 * Inventory's Movy check, straight from the same API its page calls: one seed, then every original-audio
 * server at once. A yes is any one of them; a no is all of them answering that they haven't got it.
 * Gateway errors and timeouts are never counted as a no.
 */
export async function movyInventoryCheck(
	what: What,
	title: string,
	year: string,
	imdb = '',
	original = ''
): Promise<'yes' | 'no' | 'rate limited' | 'no answer'> {
	if (rateLimitedFor('Movy') > 0) return 'rate limited';
	const extra: Extra = { title, year, imdb, original };
	const stop = new AbortController();
	const ask = askServers(what, API_SERVERS, stop.signal, extra);
	const first = await ask.first;
	if (first) {
		stop.abort();
		noteSourceAnswer('Movy', what, true);
		return 'yes';
	}
	const summary = await ask.all;
	if (summary.limited) return 'rate limited';
	if (summary.seedFailed || summary.failed > 0) return 'no answer';
	if (summary.no > 0) {
		noteSourceAnswer('Movy', what, false);
		return 'no';
	}
	return 'no answer';
}
