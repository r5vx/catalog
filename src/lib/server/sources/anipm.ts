/**
 * AniPM (anipm.pk): anime streaming source with a pure JSON search + playback-bootstrap API
 * (zero Cloudflare on API calls, sub + dub, films and series). Video playback opens the
 * settlar embed page out of sight (electron/main.cjs, findOnAnimeEmbedNow) and relays the HLS.
 */
import type { FileOption } from '../showbox';
import { electronMovyFind } from '../electron-fetch';
import { trustVideoHost } from '../relayHosts';
import { noteRefusal } from '../siteRefusals';

export const ANIPM_DOMAINS = [
	'https://anipm.pk',
	'https://ani.nz',
	'https://ani.vg',
	'https://ani.pm',
	'https://anipm.net',
	'https://anipm.org',
	'https://anipm.xyz',
	'https://anipm.live',
	'https://anipm.online'
] as const;

let activeSite: string = ANIPM_DOMAINS[0];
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
}

export interface AnipmBootstrap {
	id: number;
	availability: { sub: boolean; dub: boolean };
	episodes: number[];
	settlarSelection: string;
}

const searchCache = new Map<string, { until: number; items: AnipmItem[] }>();
const bootCache = new Map<string, { until: number; data: AnipmBootstrap | null }>();
const streamCache = new Map<string, { until: number; url: string }>();

async function tryDomainJson<T>(origin: string, path: string, timeoutMs = 8000): Promise<{ ok: true; data: T } | { ok: false; clientError?: boolean }> {
	try {
		const resp = await fetch(`${origin}${path}`, {
			headers: { 'User-Agent': UA, Accept: 'application/json', Referer: `${origin}/` },
			signal: AbortSignal.timeout(timeoutMs)
		});
		if (!resp.ok) {
			return { ok: false, clientError: resp.status === 404 || resp.status === 400 };
		}
		const ct = resp.headers.get('content-type') ?? '';
		if (ct && !/json/i.test(ct)) return { ok: false };
		return { ok: true, data: (await resp.json()) as T };
	} catch {
		return { ok: false };
	}
}

async function findWorkingMirror(failedOrigin: string): Promise<string | null> {
	for (const mirror of ANIPM_DOMAINS) {
		if (mirror === failedOrigin) continue;
		const probe = await tryDomainJson<{ items?: unknown[] }>(mirror, '/api/anime/search?q=naruto', 6000);
		if (probe.ok) {
			console.warn(`[anipm] ${failedOrigin} failed — switched to backup domain ${mirror}`);
			activeSite = mirror;
			return mirror;
		}
	}
	return null;
}

async function anipmJson<T>(path: string): Promise<T | null> {
	const tried = activeSite;
	const first = await tryDomainJson<T>(tried, path, 10_000);
	if (first.ok) return first.data;
	if (first.clientError) return null;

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
	if (activeSite !== tried) {
		const retry = await tryDomainJson<T>(activeSite, path, 8000);
		if (retry.ok) return retry.data;
		if (retry.clientError) return null;
	}
	noteRefusal('AniPM');
	return null;
}

export async function searchAnipm(query: string): Promise<AnipmItem[]> {
	const key = query.trim().toLowerCase();
	if (!key) return [];
	const hit = searchCache.get(key);
	if (hit && hit.until > Date.now()) return hit.items;
	const data = await anipmJson<{ items?: Array<{ id?: number; source?: string; slug?: string; title?: string; native?: string; year?: number | null; type?: string }> }>(
		`/api/anime/search?q=${encodeURIComponent(query.trim())}`
	);
	if (!data) return [];
	const items: AnipmItem[] = (data.items ?? [])
		.filter((r) => typeof r.id === 'number' && r.id > 0 && r.title)
		.map((r) => ({
			id: r.id!,
			source: r.source === 'anilist' ? 'anilist' : 'settlar',
			slug: String(r.slug ?? ''),
			title: String(r.title ?? ''),
			native: String(r.native ?? ''),
			year: typeof r.year === 'number' ? r.year : null,
			type: String(r.type ?? '')
		}));
	searchCache.set(key, { until: Date.now() + 24 * HOUR, items });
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
	if (!data) {
		bootCache.set(key, { until: Date.now() + 2 * MINUTE, data: null });
		return null;
	}
	const eps = new Set<number>();
	for (const e of data.core?.episodes ?? []) {
		const n = typeof e === 'number' ? e : Number(e?.number ?? e?.ep);
		if (Number.isFinite(n) && n > 0) eps.add(n);
	}
	for (const k of Object.keys(data.anipmPackages?.episodes ?? {})) {
		const n = Number(k);
		if (Number.isFinite(n) && n > 0) eps.add(n);
	}
	const result: AnipmBootstrap = {
		id,
		availability: { sub: Boolean(data.availability?.sub), dub: Boolean(data.availability?.dub) },
		episodes: [...eps].sort((a, b) => a - b),
		settlarSelection: typeof data.settlarSelection === 'string' ? data.settlarSelection : ''
	};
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
	avail: { sub: boolean; dub: boolean },
	source: 'anilist' | 'settlar' = 'settlar'
): FileOption[] {
	const out: FileOption[] = [];
	if (avail.sub) {
		out.push({
			fid: -19,
			quality: '1080p',
			name: 'AniPM · Japanese audio',
			size: '',
			source: 'AniPM',
			audio: 'Japanese',
			shareKey: anipmShareKey(id, ep, 'sub', source)
		});
	}
	if (avail.dub) {
		out.push({
			fid: -20,
			quality: '1080p',
			name: 'AniPM · English dub',
			size: '',
			source: 'AniPM',
			audio: 'English',
			shareKey: anipmShareKey(id, ep, 'dub', source)
		});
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

	const found = await electronMovyFind(sess.embedUrl, undefined, 'animeembed', `${activeSite}/`);
	if (!found.url) return { url: '', why: found.error || 'AniPM did not return a video stream' };
	trustVideoHost(found.url, 'anipm');
	streamCache.set(shareKey, { until: Date.now() + 10 * MINUTE, url: found.url });
	return { url: found.url, why: '' };
}
