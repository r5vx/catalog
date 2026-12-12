/**
 * KickAssAnime (kaa.lt) — account-free anime streaming source with open JSON search,
 * episode listing, and direct HLS manifests (no Cloudflare challenge, relayed for TV & phone).
 */
import type { FileOption } from '../showbox';
import { trustVideoHost } from '../relayHosts';
import { looksLikeCheck, noteRefusal, REFUSING_STATUS } from '../siteRefusals';

const SITE = 'https://kaa.lt';
const PLAYER_ORIGIN = 'https://krussdomi.com';
const UA =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const KAA_HEADERS: Record<string, string> = {
	'User-Agent': UA,
	Referer: `${PLAYER_ORIGIN}/`,
	Origin: PLAYER_ORIGIN
};

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export interface KaaShow {
	slug: string;
	name: string;
	en: string;
	type: string;
	start: string | null;
	locales: string[];
}

export interface KaaEpisode {
	number: number;
	slug: string;
}

const searchCache = new Map<string, { until: number; items: KaaShow[] }>();
const showCache = new Map<string, { until: number; item: KaaShow | null }>();
const epCache = new Map<string, { until: number; items: KaaEpisode[] }>();
const streamCache = new Map<string, { until: number; url: string }>();

async function kaaJson<T>(path: string, body?: unknown): Promise<T | null> {
	try {
		const headers: Record<string, string> = {
			'User-Agent': UA,
			Accept: 'application/json',
			Origin: SITE,
			Referer: `${SITE}/`
		};
		if (body !== undefined) headers['Content-Type'] = 'application/json';
		const resp = await fetch(`${SITE}${path}`, {
			method: body !== undefined ? 'POST' : 'GET',
			headers,
			body: body !== undefined ? JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout(10_000)
		});
		if (!resp.ok) {
			if (REFUSING_STATUS.has(resp.status)) noteRefusal('KickAssAnime');
			return null;
		}
		const ct = resp.headers.get('content-type') ?? '';
		if (ct && !/json|javascript|text\/plain/i.test(ct)) {
			// Only the site's check page is a refusal; any other page is nothing found.
			if (looksLikeCheck(await resp.text().catch(() => ''))) noteRefusal('KickAssAnime');
			return null;
		}
		return (await resp.json()) as T;
	} catch {
		// (A slow or dropped answer isn't a refusal: siteRefusals.ts REFUSING_STATUS.)
		return null;
	}
}

export async function searchKaa(query: string): Promise<KaaShow[]> {
	const key = query.trim().toLowerCase();
	if (!key) return [];
	const hit = searchCache.get(key);
	if (hit && Date.now() < hit.until) return hit.items;
	type Row = {
		slug?: string;
		title?: string;
		title_en?: string;
		type?: string;
		year?: number;
		locales?: string[];
	};
	const rows = await kaaJson<Row[]>('/api/search', { query: query.trim() });
	const items: KaaShow[] = (Array.isArray(rows) ? rows : [])
		.filter((r) => r.slug && (r.title || r.title_en))
		.map((r) => ({
			slug: r.slug!,
			name: r.title || r.title_en || '',
			en: r.title_en || '',
			type: r.type || 'tv',
			start: r.year ? `${r.year}-01-01` : null,
			locales: Array.isArray(r.locales) ? r.locales : []
		}));
	searchCache.set(key, { until: Date.now() + 2 * HOUR, items });
	return items;
}

/**
 * How many entries KickAssAnime's own list has (each season, film and special counts once; shows it
 * only names, with no episodes, aren't in it). Two questions: the first page says how many pages of
 * 30 there are, the last page how many are on it. For the inventory's "Its whole list".
 */
export async function kaaCatalogCount(): Promise<number | null> {
	type ListPage = { maxPage?: number; result?: unknown[] };
	const first = await kaaJson<ListPage>('/api/anime?page=1');
	const pages = Number(first?.maxPage);
	const per = first?.result?.length ?? 0;
	if (!Number.isInteger(pages) || pages < 1 || !per) return null;
	if (pages === 1) return per;
	const last = await kaaJson<ListPage>(`/api/anime?page=${pages}`);
	return last?.result ? (pages - 1) * per + last.result.length : null;
}

export async function kaaShowDetails(slug: string): Promise<KaaShow | null> {
	const hit = showCache.get(slug);
	if (hit && Date.now() < hit.until) return hit.item;
	type Detail = {
		slug?: string;
		title?: string;
		title_en?: string;
		type?: string;
		year?: number;
		start_date?: string;
		locales?: string[];
	};
	const d = await kaaJson<Detail>(`/api/show/${encodeURIComponent(slug)}`);
	const item: KaaShow | null = d?.slug
		? {
				slug: d.slug,
				name: d.title || d.title_en || '',
				en: d.title_en || '',
				type: d.type || 'tv',
				start: d.start_date?.slice(0, 10) || (d.year ? `${d.year}-01-01` : null),
				locales: Array.isArray(d.locales) ? d.locales : []
			}
		: null;
	showCache.set(slug, { until: Date.now() + 6 * HOUR, item });
	return item;
}

export async function kaaEpisodes(slug: string, lang: 'ja-JP' | 'en-US' = 'ja-JP'): Promise<KaaEpisode[]> {
	const key = `${slug}|${lang}`;
	const hit = epCache.get(key);
	if (hit && Date.now() < hit.until) return hit.items;
	type Page = {
		pages?: { number: number }[];
		result?: { slug?: string; episode_number?: number; episode_string?: string }[];
	};
	// Page 1, not `ep=1`: a film is episode 0 there, and asking from episode 1 gave an empty page,
	// so no film was ever found on KickAssAnime (Jujutsu Kaisen 0, Suzume; the inventory, 2026-12-11).
	const first = await kaaJson<Page>(`/api/show/${encodeURIComponent(slug)}/episodes?page=1&lang=${lang}`);
	if (!first?.result?.length) {
		epCache.set(key, { until: Date.now() + 30 * MINUTE, items: [] });
		return [];
	}
	const seen = new Map<number, KaaEpisode>();
	let zero: KaaEpisode | null = null;
	const add = (rows?: Page['result']) => {
		for (const r of rows ?? []) {
			const n = Number(r.episode_number ?? r.episode_string);
			if (n === 0 && r.slug) zero ??= { number: 0, slug: r.slug };
			if (Number.isInteger(n) && n > 0 && r.slug && !seen.has(n)) {
				seen.set(n, { number: n, slug: r.slug });
			}
		}
	};
	add(first.result);
	const pageNums = (first.pages ?? []).map((p) => p.number).filter((n) => n > 1).slice(0, 12);
	if (pageNums.length) {
		const rest = await Promise.all(
			pageNums.map((p) => kaaJson<Page>(`/api/show/${encodeURIComponent(slug)}/episodes?page=${p}&lang=${lang}`))
		);
		for (const page of rest) add(page?.result);
	}
	// Episode 0 counts only when it's all there is (a film, a one-off special); a series' episode 0
	// (a prologue) would shift its numbering.
	const items = seen.size ? [...seen.values()].sort((a, b) => a.number - b.number) : zero ? [zero] : [];
	epCache.set(key, { until: Date.now() + 6 * HOUR, items });
	return items;
}

export function kaaShareKey(slug: string, epNum: number, epSlug: string, kind: 'sub' | 'dub'): string {
	return `kaa:${slug}:${epNum}:${epSlug}:${kind}`;
}

export function parseKaaShareKey(
	shareKey: string
): { slug: string; epNum: number; epSlug: string; kind: 'sub' | 'dub' } | null {
	const m = shareKey.match(/^kaa:([^:]+):(\d+):([^:]+):(sub|dub)$/);
	if (!m) return null;
	return { slug: m[1], epNum: Number(m[2]), epSlug: m[3], kind: m[4] as 'sub' | 'dub' };
}

export function kaaCopies(
	slug: string,
	epNum: number,
	subSlug: string | null,
	dubSlug: string | null
): FileOption[] {
	const list: FileOption[] = [];
	if (subSlug) {
		list.push({
			fid: -33,
			quality: '1080p',
			name: `KickAssAnime · Japanese audio`,
			size: '',
			source: 'KickAssAnime',
			audio: 'Japanese',
			shareKey: kaaShareKey(slug, epNum, subSlug, 'sub')
		});
	}
	if (dubSlug) {
		list.push({
			fid: -34,
			quality: '1080p',
			name: `KickAssAnime · English dub`,
			size: '',
			source: 'KickAssAnime',
			audio: 'English',
			shareKey: kaaShareKey(slug, epNum, dubSlug, 'dub')
		});
	}
	return list;
}

function findM3u8(html: string): string | null {
	const plain = html.match(/https?:\/\/[^"'<>\s&]+\.m3u8(?:\?[^"'<>\s&]*)?/i);
	if (plain) return plain[0];
	const b64 = html.match(/atob\(["']([A-Za-z0-9+/=]+)["']\)/);
	if (b64) {
		try {
			const decoded = Buffer.from(b64[1], 'base64').toString();
			const inner = decoded.match(/https?:\/\/[^\s"'<>&]+\.m3u8(?:\?[^\s"'<>&]*)?/i);
			if (inner) return inner[0];
		} catch {}
	}
	const jsonSrc = html.match(/"(?:src|file|source|url|video_url)":\s*"(https?:[^"]+\.m3u8[^"]*)"/i);
	if (jsonSrc) return jsonSrc[1].replace(/\\\//g, '/');
	return null;
}

export async function kaaStream(shareKey: string, fresh = false): Promise<{ url: string; why: string }> {
	const parsed = parseKaaShareKey(shareKey);
	if (!parsed) return { url: '', why: '' };
	const hit = streamCache.get(shareKey);
	if (hit && !fresh && Date.now() < hit.until) {
		trustVideoHost(hit.url, 'kaa');
		return { url: hit.url, why: '' };
	}
	type EpResp = { servers?: { name?: string; src?: string }[] };
	const ep = await kaaJson<EpResp>(
		`/api/show/${encodeURIComponent(parsed.slug)}/episode/ep-${parsed.epNum}-${encodeURIComponent(parsed.epSlug)}`
	);
	const servers = ep?.servers ?? [];
	if (!servers.length) console.warn(`[kaa] no servers for ep ${parsed.epNum} of ${parsed.slug}`);
	for (const srv of servers) {
		if (!srv.src) continue;
		try {
			const resp = await fetch(srv.src, {
				headers: { 'User-Agent': UA, Referer: `${SITE}/` },
				signal: AbortSignal.timeout(10_000)
			});
			if (!resp.ok) { console.warn(`[kaa] server ${srv.name ?? '?'} returned ${resp.status}`); continue; }
			const html = await resp.text();
			const m3u8 = findM3u8(html);
			if (m3u8) {
				trustVideoHost(m3u8, 'kaa');
				streamCache.set(shareKey, { until: Date.now() + 30 * MINUTE, url: m3u8 });
				return { url: m3u8, why: '' };
			}
			console.warn(`[kaa] no m3u8 found in ${srv.name ?? '?'} (${html.length} chars)`);
		} catch (e) { console.warn(`[kaa] server ${srv.name ?? '?'} error:`, e); }
	}
	return { url: '', why: "KickAssAnime couldn't load this episode right now" };
}
