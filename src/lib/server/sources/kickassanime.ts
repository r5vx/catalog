/**
 * KickAssAnime (kaa.al; formerly kaa.lt, which now redirects there) — account-free anime streaming source with open JSON search,
 * episode listing, and direct HLS manifests (no Cloudflare challenge, relayed for TV & phone).
 */
import type { FileOption } from '../showbox';
import { trustVideoHost } from '../relayHosts';
import { noteNoAnswer } from '../noAnswer';
import { looksLikeCheck, noteRefusal, REFUSING_STATUS, sourceFetch } from '../siteRefusals';

const SITE = 'https://kaa.al';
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
		const resp = await sourceFetch('KickAssAnime', `${SITE}${path}`, {
			method: body !== undefined ? 'POST' : 'GET',
			headers,
			body: body !== undefined ? JSON.stringify(body) : undefined,
			timeout: 10_000
		});
		if (!resp.ok) {
			if (REFUSING_STATUS.has(resp.status)) noteRefusal('KickAssAnime');
			else if (resp.status !== 404) noteNoAnswer('KickAssAnime');
			return null;
		}
		const ct = resp.headers.get('content-type') ?? '';
		if (ct && !/json|javascript|text\/plain/i.test(ct)) {
			// Only the site's check page is a refusal; any other page is nothing found.
			if (looksLikeCheck(await resp.text().catch(() => ''))) noteRefusal('KickAssAnime');
			else noteNoAnswer('KickAssAnime');
			return null;
		}
		return (await resp.json()) as T;
	} catch {
		noteNoAnswer('KickAssAnime');
		return null;
	}
}

/**
 * Its full search, with everything of that name: the quick one stops at five, and Attack on Titan's last
 * season wasn't among them (2026-12-15).
 */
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
	const found = await kaaJson<{ result?: Row[] }>('/api/fsearch', { page: 1, query: query.trim() });
	const rows = found?.result;
	if (!Array.isArray(rows)) {
		if (found != null) noteNoAnswer('KickAssAnime');
		return [];
	}
	const items: KaaShow[] = rows
		// (With no languages it's only named there, with nothing to play.)
		.filter((r) => r.slug && (r.title || r.title_en) && r.locales?.length !== 0)
		.map((r) => ({
			slug: r.slug!,
			name: r.title || r.title_en || '',
			en: r.title_en || '',
			type: r.type || 'tv',
			start: r.year ? `${r.year}-01-01` : null,
			locales: Array.isArray(r.locales) ? r.locales : []
		}));
	if (items.length) searchCache.set(key, { until: Date.now() + 2 * HOUR, items });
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
	if (item) showCache.set(slug, { until: Date.now() + 6 * HOUR, item });
	else if (d != null) noteNoAnswer('KickAssAnime');
	return item;
}

export async function kaaEpisodes(slug: string, lang: 'ja-JP' | 'en-US' = 'ja-JP'): Promise<KaaEpisode[]> {
	const key = `${slug}|${lang}`;
	const hit = epCache.get(key);
	if (hit && Date.now() < hit.until) return hit.items;
	type Page = {
		pages?: ({ number: number | string } | number | string)[];
		result?: { slug?: string; episode_number?: number; episode_string?: string }[];
	};
	// Page 1, not `ep=1`: a film is episode 0 there, and asking from episode 1 gave an empty page,
	// so no film was ever found on KickAssAnime (Jujutsu Kaisen 0, Suzume; the inventory, 2026-12-11).
	const first = await kaaJson<Page>(`/api/show/${encodeURIComponent(slug)}/episodes?page=1&lang=${lang}`);
	// "No pages" and nothing else is its answer for a language the title isn't in. Taken for no answer at
	// all, it left nearly every anime's list unfinished, as few have every OVA dubbed (2026-12-14).
	if (Array.isArray(first?.pages) && !first.pages.length && !first.result?.length) {
		epCache.set(key, { until: Date.now() + 30 * MINUTE, items: [] });
		return [];
	}
	if (!Array.isArray(first?.result)) {
		if (first != null) noteNoAnswer('KickAssAnime');
		return [];
	}
	if (!first.result.length) return [];
	const seen = new Map<number, KaaEpisode>();
	let zero: KaaEpisode | null = null;
	let complete = true;
	const add = (rows?: Page['result']) => {
		for (const r of rows ?? []) {
			const n = Number(r?.episode_number ?? r?.episode_string);
			if (!r?.slug || !Number.isFinite(n)) {
				complete = false;
				continue;
			}
			if (n === 0 && r.slug) zero ??= { number: 0, slug: r.slug };
			if (Number.isInteger(n) && n > 0 && r.slug && !seen.has(n)) {
				seen.set(n, { number: n, slug: r.slug });
			}
		}
	};
	add(first.result);
	const pages = first.pages ?? [];
	const numbers = Array.isArray(pages) ? pages.map(p => Number(typeof p === 'object' ? p?.number : p)) : [];
	if (!Array.isArray(pages) || numbers.some(n => !Number.isSafeInteger(n) || n < 1)) complete = false;
	const pageNums = [...new Set(numbers.filter(n => Number.isSafeInteger(n) && n > 1))];
	for (let i = 0; i < pageNums.length; i += 4) {
		const rest = await Promise.all(
			pageNums.slice(i, i + 4).map((p) => kaaJson<Page>(`/api/show/${encodeURIComponent(slug)}/episodes?page=${p}&lang=${lang}`))
		);
		for (const page of rest) {
			if (Array.isArray(page?.result) && page.result.length) add(page.result);
			else complete = false;
		}
	}
	// Episode 0 counts only when it's all there is (a film, a one-off special); a series' episode 0
	// (a prologue) would shift its numbering.
	const items = seen.size ? [...seen.values()].sort((a, b) => a.number - b.number) : zero ? [zero] : [];
	if (complete && items.length) epCache.set(key, { until: Date.now() + 6 * HOUR, items });
	else noteNoAnswer('KickAssAnime');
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
	// The player page now puts its manifest in an Astro island with HTML entities and a
	// protocol-relative address ("//bl.krussdomi.com/playlist/.../master.m3u8&quot;").
	const decoded = html.replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;|&apos;/g, "'").replace(/&amp;/g, '&');
	const plain = decoded.match(/(?:https?:)?\/\/[^\s"'<>&]+\.m3u8(?:\?[^\s"'<>&]*)?/i)?.[0];
	if (plain) return plain.startsWith('//') ? `https:${plain}` : plain;
	const b64 = decoded.match(/atob\(["']([A-Za-z0-9+/=]+)["']\)/);
	if (b64) {
		try {
			const innerText = Buffer.from(b64[1], 'base64').toString();
			const inner = innerText.match(/https?:\/\/[^\s"'<>&]+\.m3u8(?:\?[^\s"'<>&]*)?/i);
			if (inner) return inner[0];
		} catch {}
	}
	const jsonSrc = decoded.match(/"(?:src|file|source|url|video_url|manifest)":\s*(?:\[[^\]]*?")?(https?:[^"]+\.m3u8[^"]*)"/i);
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
