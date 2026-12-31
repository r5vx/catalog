/**
 * AniPM (anipm.pk): anime streaming source with a pure JSON search + playback-bootstrap API
 * (zero Cloudflare on API calls, sub + dub, films and series). Video playback opens the
 * settlar embed page out of sight (electron/main.cjs, findOnAnimeEmbedNow) and relays the HLS.
 */
import type { FileOption } from '../showbox';
import { electronMovyFind } from '../electron-fetch';
import { trustVideoHost } from '../relayHosts';
import { answeredAgain, noteRefusal, REFUSING_STATUS } from '../siteRefusals';
import { noteNoAnswer } from '../noAnswer';

const ANIPM_BETA_ORIGIN = 'https://beta.cno.to';
export const ANIPM_DOMAINS = [
	'https://anipm.pk',
	'https://ani.nz',
	'https://ani.vg',
	'https://ani.pm',
	// The site's own lite and beta front ends answer from the same API when the public mirrors refuse.
	'https://lite.anipm.pk',
	'https://beta.cno.to',
	'https://anipm.net',
	'https://anipm.org',
	'https://anipm.xyz',
	'https://anipm.live',
	'https://anipm.online'
] as const;

let activeSite: string = ANIPM_DOMAINS[0];
/** Report wording, not screen text. */
const noteWhy = (text: string) => text;
let lastFailoverAt = 0;
let failoverWork: Promise<string | null> | null = null;
const EMBED_ORIGIN = 'https://embed.settlar.io';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export function activeAnipmSite(): string {
	return activeSite;
}

export const ANIPM_HEADERS: Record<string, string> = {
	'User-Agent': UA,
	Referer: `${EMBED_ORIGIN}/`,
	Origin: EMBED_ORIGIN
};

export interface AnipmItem {
	id: number;
	source: 'anilist' | 'settlar';
	slug: string;
	title: string;
	native: string;
	year: number | null;
	type: string;
	/** Its numbers on MyAnimeList and AniList, its other names, and how many episodes it has in all (0: not said). */
	mal?: number;
	anilist?: number;
	names: string[];
	count: number;
}

type AudioOptions = { sub: boolean; dub: boolean };

export interface AnipmBootstrap {
	id: number;
	availability: AudioOptions;
	episodeAudio?: Map<number, AudioOptions>;
	episodes: number[];
	settlarSelection: string;
	betaSlug?: string;
}

const searchCache = new Map<string, { until: number; items: AnipmItem[] }>();
const bootCache = new Map<string, { until: number; data: AnipmBootstrap }>();
const streamCache = new Map<string, { until: number; url: string }>();

type DomainFailure = { ok: false; clientError?: boolean; refused?: boolean; why?: string };
async function tryDomainJson<T>(origin: string, path: string, timeoutMs = 8000, signal?: AbortSignal): Promise<{ ok: true; data: T } | DomainFailure> {
	const control = new AbortController();
	const timer = setTimeout(() => control.abort(), timeoutMs);
	const stop = () => control.abort();
	if (signal) {
		if (signal.aborted) stop();
		else signal.addEventListener('abort', stop, { once: true });
	}
	try {
		const resp = await fetch(`${origin}${path}`, {
			headers: { 'User-Agent': UA, Accept: 'application/json', Referer: `${origin}/` },
			signal: control.signal
		});
		if (!resp.ok) {
			return { ok: false, clientError: resp.status === 404 || resp.status === 400, refused: REFUSING_STATUS.has(resp.status), why: `HTTP ${resp.status}` };
		}
		const ct = resp.headers.get('content-type') ?? '';
		if (ct && !/json/i.test(ct)) return { ok: false, why: `not JSON (${ct.slice(0, 40)})` };
		return { ok: true, data: (await resp.json()) as T };
	} catch (error) {
		return { ok: false, why: error instanceof Error ? error.message : String(error) };
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener('abort', stop);
	}
}

async function findWorkingMirror(failedOrigin: string): Promise<string | null> {
	// Probe the mirrors together: one unreachable domain must not spend the whole lookup timeout.
	// The first good answer wins and the other probes are aborted; the answer must be a real search
	// result, not a fast error page that happens to be JSON.
	const candidates = ANIPM_DOMAINS.filter((mirror) => mirror !== failedOrigin);
	const control = new AbortController();
	try {
		const mirror = await Promise.any(candidates.map(async (one) => {
			const probe = await tryDomainJson<{ items?: unknown[] }>(one, '/api/anime/search?q=naruto', 6000, control.signal);
			if (!probe.ok) throw new Error(probe.why || 'no answer');
			if (!Array.isArray(probe.data?.items) || !probe.data.items.length) throw new Error(noteWhy('search answer had no items'));
			return one;
		}));
		control.abort();
		console.warn(`[anipm] ${failedOrigin} failed - switched to backup domain ${mirror}`);
		activeSite = mirror;
		return mirror;
	} catch {
		control.abort();
		return null;
	}
}

// Title checks and Watch can request the same search or episode at once.
const pendingListings = new Map<string, Promise<unknown>>();
function anipmJson<T>(path: string): Promise<T | null> {
	if (path.startsWith('/api/anime/settlar/session')) return requestJson<T>(path);
	const pending = pendingListings.get(path);
	if (pending) return pending as Promise<T | null>;
	const request = requestJson<T>(path).finally(() => pendingListings.delete(path));
	pendingListings.set(path, request);
	return request;
}

async function requestJson<T>(path: string): Promise<T | null> {
	const tried = activeSite;
	const first = await tryDomainJson<T>(tried, path, 10_000);
	if (first.ok) { answeredAgain('AniPM'); return first.data; }
	if (first.clientError) return null;
	const failures = [noteWhy(`${tried}: ${first.why || 'unknown'}`)];

	// Active domain failed (down, TLS/DNS error, Cloudflare, or parked HTML):
	// share one in-flight failover across concurrent calls so parallel requests don't trip noteRefusal().
	if (activeSite === tried && (failoverWork || Date.now() - lastFailoverAt > 30_000)) {
		if (!failoverWork) {
			lastFailoverAt = Date.now();
			failoverWork = findWorkingMirror(tried).finally(() => {
				failoverWork = null;
			});
		}
		await failoverWork;
	}
	let refused = first.refused === true;
	if (activeSite !== tried) {
		const retry = await tryDomainJson<T>(activeSite, path, 8000);
		if (retry.ok) { answeredAgain('AniPM'); return retry.data; }
		if (retry.clientError) return null;
		failures.push(noteWhy(`${activeSite}: ${retry.why || 'unknown'}`));
		// The first site refusing still counts when the mirror fails with a network error, so the
		// refusal report and its failure detail are not lost.
		refused = refused || retry.refused === true;
	}
	if (refused) noteRefusal('AniPM', false, failures.join(' | '));
	else noteNoAnswer('AniPM');
	return null;
}

export async function searchAnipm(query: string): Promise<AnipmItem[]> {
	const key = query.trim().toLowerCase();
	if (!key) return [];
	const hit = searchCache.get(key);
	if (hit && hit.until > Date.now()) return hit.items;
	type Row = {
		id?: number; source?: string; slug?: string; title?: string; native?: string; year?: number | null; type?: string;
		malId?: number | null; anilistId?: number | null; episodeCount?: number | null; providerTitles?: string[] | null;
	};
	const number = (value: unknown) => (Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : undefined);
	const data = await anipmJson<{ items?: Row[] }>(
		`/api/anime/search?q=${encodeURIComponent(query.trim())}`
	);
	if (!data) return [];
	if (!Array.isArray(data.items)) {
		noteNoAnswer('AniPM');
		return [];
	}
	const items: AnipmItem[] = data.items
		.filter((r) => typeof r?.id === 'number' && r.id > 0 && typeof r.title === 'string' && r.title.trim())
		.map((r) => ({
			id: r.id!,
			source: r.source === 'anilist' ? 'anilist' : 'settlar',
			slug: String(r.slug ?? ''),
			title: String(r.title ?? ''),
			native: String(r.native ?? ''),
			year: typeof r.year === 'number' ? r.year : null,
			type: String(r.type ?? ''),
			mal: number(r.malId),
			anilist: number(r.anilistId) ?? (r.source === 'anilist' ? r.id : undefined),
			names: (Array.isArray(r.providerTitles) ? r.providerTitles : []).filter((name) => typeof name === 'string' && name.trim()),
			count: number(r.episodeCount) ?? 0
		}));
	if (items.length !== data.items.length) noteNoAnswer('AniPM');
	else if (items.length) searchCache.set(key, { until: Date.now() + 6 * HOUR, items });
	return items;
}

export async function anipmBootstrap(
	id: number,
	ep = 1,
	lang: 'sub' | 'dub' = 'sub',
	source: 'anilist' | 'settlar' = 'settlar'
): Promise<AnipmBootstrap | null> {
	const key = `${source}:${id}:${ep}:${lang}`;
	const hit = bootCache.get(key);
	if (hit && hit.until > Date.now()) return hit.data;
	const data = await anipmJson<{
		availability?: { sub?: boolean; dub?: boolean };
		settlarSelection?: string;
		core?: { episodes?: Array<{ number?: number; ep?: number } | number> };
		anipmPackages?: { episodes?: Record<string, { sub?: boolean; dub?: boolean }> };
	}>(`/api/anime/playback-bootstrap/${source}/${id}?ep=${ep}&lang=${lang}`);
	if (!data) return null;
	const eps = new Set<number>();
	const episodes = data.core?.episodes ?? [];
	const packages = data.anipmPackages?.episodes ?? {};
	let complete = Array.isArray(episodes) && typeof packages === 'object' && !Array.isArray(packages);
	for (const e of Array.isArray(episodes) ? episodes : []) {
		const n = typeof e === 'number' ? e : Number(e?.number ?? e?.ep);
		if (Number.isSafeInteger(n) && n > 0) eps.add(n);
		else if (!Number.isFinite(n)) complete = false;
	}
	// The top-level availability describes the requested episode only. For
	// example, Genshiken OVA adds Japanese audio on episodes 2 and 3.
	const availability = { sub: data.availability?.sub === true, dub: data.availability?.dub === true };
	const episodeAudio = new Map<number, AudioOptions>();
	for (const [key, tracks] of Object.entries(packages)) {
		const number = Number(key);
		if (!Number.isSafeInteger(number) || number < 1) continue;
		eps.add(number);
		episodeAudio.set(number, {
			sub: tracks?.sub === undefined ? availability.sub : tracks.sub === true,
			dub: tracks?.dub === undefined ? availability.dub : tracks.dub === true
		});
	}
	const result: AnipmBootstrap = {
		id, availability, episodeAudio,
		episodes: [...eps].sort((a, b) => a - b),
		settlarSelection: typeof data.settlarSelection === 'string' ? data.settlarSelection : ''
	};
	if (!complete || (!data.availability && !episodeAudio.size)) noteNoAnswer('AniPM');
	else if (hasAnipmAudio(result)) bootCache.set(key, { until: Date.now() + 4 * HOUR, data: result });
	return result;
}

export function hasAnipmAudio(boot: AnipmBootstrap): boolean {
	if (boot.availability.sub || boot.availability.dub) return true;
	return Array.from(boot.episodeAudio?.values() ?? []).some(tracks => tracks.sub || tracks.dub);
}

/** Some AniList specials have a subtitle track in AniPM's Beta player only.
 * Keep those in the site's player so they retain its subtitle renderer. */
export async function anipmSpecial(id: number, source: AnipmItem['source']): Promise<AnipmBootstrap | null> {
	const boot = await anipmBootstrap(id, 1, 'sub', source);
	if (source !== 'anilist' || (boot && hasAnipmAudio(boot))) return boot;
	const key = `beta:${id}`;
	const hit = bootCache.get(key);
	if (hit && hit.until > Date.now()) return hit.data;
	const data = await anipmJson<{
		available?: boolean; origin?: string; path?: string; sub?: boolean; dub?: boolean; episodes?: number[];
	}>(`/api/anime/beta-server/${id}?ep=1&lang=sub`);
	const slug = typeof data?.path === 'string' ? data.path.match(/^\/watch\/([a-z0-9-]+)$/)?.[1] : undefined;
	if (!data?.available || data.origin !== ANIPM_BETA_ORIGIN || !slug?.endsWith(`-${id}`) || !Array.isArray(data.episodes)) return null;
	const episodes = data.episodes.filter(n => Number.isSafeInteger(n) && n > 0);
	if (!episodes.length) return null;
	const result = {
		id, episodes, betaSlug: slug, settlarSelection: '',
		availability: { sub: data.sub === true, dub: data.dub === true }
	};
	if (!hasAnipmAudio(result)) return null;
	bootCache.set(key, { until: Date.now() + 4 * HOUR, data: result });
	return result;
}

export function anipmShareKey(id: number, ep: number, kind: 'sub' | 'dub', source: 'anilist' | 'settlar' = 'settlar'): string {
	return `anipm:${source}:${id}:${ep}:${kind}`;
}

export function parseAnipmShareKey(key: string): { source: 'anilist' | 'settlar'; id: number; ep: number; kind: 'sub' | 'dub' } | null {
	const m = /^anipm:(?:(anilist|settlar):)?(\d+):(\d+):(sub|dub)$/.exec(key);
	if (!m) return null;
	return { source: (m[1] as 'anilist' | 'settlar') || 'settlar', id: Number(m[2]), ep: Number(m[3]), kind: m[4] as 'sub' | 'dub' };
}

export function anipmCopies(
	id: number,
	ep: number,
	avail: AudioOptions,
	source: 'anilist' | 'settlar' = 'settlar',
	betaSlug?: string,
	parts = 1
): FileOption[] {
	const out: FileOption[] = [];
	const multi = parts > 1 ? { part: ep } : {};
	if (avail.sub) {
		out.push({
			fid: -19,
			quality: '1080p',
			name: parts > 1 ? `AniPM · Part ${ep} · Japanese audio` : 'AniPM · Japanese audio',
			size: '',
			source: 'AniPM',
			audio: 'Japanese',
			shareKey: anipmShareKey(id, ep, 'sub', source),
			...multi
		});
	}
	if (avail.dub) {
		out.push({
			fid: -20,
			quality: '1080p',
			name: parts > 1 ? `AniPM · Part ${ep} · English dub` : 'AniPM · English dub',
			size: '',
			source: 'AniPM',
			audio: 'English',
			shareKey: anipmShareKey(id, ep, 'dub', source),
			...multi
		});
	}
	if (betaSlug) {
		for (const file of out) {
			const kind = file.audio === 'English' ? 'dub' : 'sub';
			file.name += ' · Beta player';
			file.quality = 'Auto';
			file.shareKey = `anipm-beta:${betaSlug}:${ep}:${kind}`;
		}
	}
	return out;
}

export async function anipmStream(shareKey: string, fresh = false): Promise<{ url: string; why: string }> {
	const parsed = parseAnipmShareKey(shareKey);
	if (!parsed) return { url: '', why: 'invalid AniPM key' };
	const hit = streamCache.get(shareKey);
	if (!fresh && hit && hit.until > Date.now()) return { url: hit.url, why: '' };

	const boot = await anipmBootstrap(parsed.id, parsed.ep, parsed.kind, parsed.source);
	if (!boot?.settlarSelection) return { url: '', why: 'AniPM has no playback session for this episode' };

	const q = new URLSearchParams({
		selection: boot.settlarSelection,
		provider: 'anipm',
		ep: String(parsed.ep),
		channel: parsed.kind,
		telemetry: '0'
	});
	const sess = await anipmJson<{ embedUrl?: string }>(`/api/anime/settlar/session?${q.toString()}`);
	if (!sess?.embedUrl) return { url: '', why: 'AniPM could not start a stream session' };

	const found = await electronMovyFind(sess.embedUrl, AbortSignal.timeout(30_000), 'animeembed', `${activeSite}/`).catch(() => ({ url: '', error: 'timed out' }));
	if (!found.url) return { url: '', why: found.error || 'AniPM did not return a video stream' };
	trustVideoHost(found.url, 'anipm');
	streamCache.set(shareKey, { until: Date.now() + 10 * MINUTE, url: found.url });
	return { url: found.url, why: '' };
}
