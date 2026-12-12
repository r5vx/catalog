/**
 * AnimeSuge (animesuge.cz): drop-in Aniwave-family anime source (AJAX search, episode list,
 * soft-sub + dub servers, films and series). Video playback resolves the megaplay.buzz embed
 * out of sight (electron/main.cjs, findOnAnimeEmbedNow) and relays the HLS.
 */
import type { FileOption } from '../showbox';
import { electronMovyFind } from '../electron-fetch';
import { trustVideoHost } from '../relayHosts';
import { looksLikeCheck, noteRefusal, REFUSING_STATUS } from '../siteRefusals';

const SITE = 'https://animesuge.cz';
const PLAYER_ORIGIN = 'https://megaplay.buzz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const MINUTE = 60 * 1000;
/**
 * Answers that mean the site is turning lookups away. Until 2026-12-10 any odd answer counted, and
 * one refusal marks every answer for the next 10 minutes as refused, so the inventory scan rested
 * AnimeSuge most of the night (298 titles in 7 hours) while the site answered fine.
 */
const BLOCKING = REFUSING_STATUS;
const HOUR = 60 * MINUTE;

export const ANIMESUGE_HEADERS: Record<string, string> = {
	'User-Agent': UA,
	Referer: `${PLAYER_ORIGIN}/`,
	Origin: PLAYER_ORIGIN
};

export interface AnimesugeEntry {
	slug: string;
	name: string;
	jp: string;
	type: string;
	year: number | null;
}

const searchCache = new Map<string, { until: number; items: AnimesugeEntry[] }>();
const showInfoCache = new Map<string, { until: number; info: { id: number; start: string | null } | null }>();
const epCache = new Map<number, { until: number; eps: Map<number, string> }>();
const serverCache = new Map<string, { until: number; servers: { sub?: string; dub?: string } }>();
const streamCache = new Map<string, { until: number; url: string }>();

const unescape = (s: string) =>
	s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&eacute;/g, 'é').replace(/&[a-z]+;/g, '');

async function ajaxJson<T>(path: string, referer = `${SITE}/`): Promise<T | null> {
	try {
		const resp = await fetch(`${SITE}${path}`, {
			headers: { 'User-Agent': UA, 'X-Requested-With': 'XMLHttpRequest', Referer: referer },
			signal: AbortSignal.timeout(10_000)
		});
		if (!resp.ok) {
			if (BLOCKING.has(resp.status)) noteRefusal('AnimeSuge');
			return null;
		}
		const ct = resp.headers.get('content-type') ?? '';
		if (ct && !/json|javascript|text\/plain/i.test(ct)) {
			// A web page instead of an answer: the site's check page is a refusal, anything else
			// (an empty episode list's page) is only nothing found.
			if (looksLikeCheck(await resp.text().catch(() => ''))) noteRefusal('AnimeSuge');
			return null;
		}
		return (await resp.json()) as T;
	} catch {
		// A dropped connection or a slow answer isn't the site turning Catalog away: counting it as
		// one hid AnimeSuge for the next 10 minutes and sent a "refused" problem report (2026-12-11).
		return null;
	}
}

export async function searchAnimesuge(query: string): Promise<AnimesugeEntry[]> {
	const key = query.trim().toLowerCase();
	if (!key) return [];
	const hit = searchCache.get(key);
	if (hit && hit.until > Date.now()) return hit.items;
	const data = await ajaxJson<{ result?: { html?: string } }>(`/ajax/anime/search?keyword=${encodeURIComponent(query.trim())}`);
	if (!data) return [];
	const html = data.result?.html ?? '';
	const items: AnimesugeEntry[] = [];
	for (const chunk of html.split('<a class="item"').slice(1)) {
		const slug = chunk.match(/href="(?:https?:\/\/[^"/]+)?\/anime\/([^"/?#]+)"/)?.[1];
		const name = chunk.match(/class="name[^"]*"[^>]*>([^<]+)</)?.[1];
		if (!slug || !name) continue;
		const jp = chunk.match(/data-jp="([^"]*)"/)?.[1] ?? '';
		const meta = chunk.match(/class="(?:meta|info)"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? chunk;
		const yearMatch = meta.match(/\b(19\d{2}|20\d{2})\b/);
		const typeMatch = meta.match(/\b(TV|MOVIE|OVA|ONA|SPECIAL)\b/i);
		items.push({
			slug,
			name: unescape(name.trim()),
			jp: unescape(jp.trim()),
			type: typeMatch ? typeMatch[1].toUpperCase() : '',
			year: yearMatch ? Number(yearMatch[1]) : null
		});
	}
	searchCache.set(key, { until: Date.now() + 24 * HOUR, items });
	return items;
}

const MONTHS: Record<string, string> = {
	jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
	jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12'
};

function parseAiredDate(html: string): string | null {
	const raw = html.match(/itemprop="dateCreated"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? '';
	const m = raw.match(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(19\d{2}|20\d{2})/i);
	if (m) return `${m[3]}-${MONTHS[m[1].slice(0, 3).toLowerCase()]}-${m[2].padStart(2, '0')}`;
	const y = raw.match(/\b(19\d{2}|20\d{2})\b/)?.[1];
	return y ? `${y}-01-01` : null;
}

export async function animesugeShowInfo(slug: string): Promise<{ id: number; start: string | null } | null> {
	const hit = showInfoCache.get(slug);
	if (hit && hit.until > Date.now()) return hit.info;
	try {
		const resp = await fetch(`${SITE}/anime/${slug}`, {
			headers: { 'User-Agent': UA, Referer: `${SITE}/` },
			signal: AbortSignal.timeout(10_000)
		});
		if (!resp.ok) {
			if (BLOCKING.has(resp.status)) noteRefusal('AnimeSuge');
			return null;
		}
		const html = await resp.text();
		const id = Number(html.match(/data-id="(\d+)"/)?.[1] ?? 0) || null;
		const info = id ? { id, start: parseAiredDate(html) } : null;
		showInfoCache.set(slug, { until: Date.now() + 7 * 24 * HOUR, info });
		return info;
	} catch {
		// A dropped connection or a slow answer isn't the site turning Catalog away: counting it as
		// one hid AnimeSuge for the next 10 minutes and sent a "refused" problem report (2026-12-11).
		return null;
	}
}

export async function animesugeShowId(slug: string): Promise<number | null> {
	return (await animesugeShowInfo(slug))?.id ?? null;
}

export async function animesugeEpisodes(showId: number): Promise<Map<number, string>> {
	const hit = epCache.get(showId);
	if (hit && hit.until > Date.now()) return hit.eps;
	const data = await ajaxJson<{ result?: string }>(`/ajax/episode/list/${showId}`);
	const eps = new Map<number, string>();
	if (!data?.result) return eps;
	for (const m of data.result.matchAll(/<a[^>]+data-num="(\d+)"[^>]+data-ids="([^"]+)"/g)) {
		eps.set(Number(m[1]), m[2]);
	}
	if (eps.size === 0) {
		for (const m of data.result.matchAll(/data-ids="([^"]+)"[^>]+data-num="(\d+)"/g)) {
			eps.set(Number(m[2]), m[1]);
		}
	}
	if (eps.size === 0) {
		const single = data.result.match(/data-ids="([^"]+)"/)?.[1];
		if (single) eps.set(1, single);
	}
	epCache.set(showId, { until: Date.now() + 6 * HOUR, eps });
	return eps;
}

export async function animesugeServers(dataIds: string): Promise<{ sub?: string; dub?: string }> {
	const hit = serverCache.get(dataIds);
	if (hit && hit.until > Date.now()) return hit.servers;
	const data = await ajaxJson<{ result?: string }>(`/ajax/server/list?servers=${encodeURIComponent(dataIds)}`);
	const servers: { sub?: string; dub?: string } = {};
	if (!data?.result) return servers;
	for (const block of data.result.split('class="server-type').slice(1)) {
		const kind = block.match(/data-type="(sub|dub)"/i)?.[1]?.toLowerCase();
		const linkId = block.match(/data-link-id="([^"]+)"/)?.[1];
		if (kind === 'sub' && linkId && !servers.sub) servers.sub = linkId;
		if (kind === 'dub' && linkId && !servers.dub) servers.dub = linkId;
	}
	serverCache.set(dataIds, { until: Date.now() + 6 * HOUR, servers });
	return servers;
}

export function animesugeShareKey(showId: number, ep: number, kind: 'sub' | 'dub'): string {
	return `animesuge:${showId}:${ep}:${kind}`;
}

export function parseAnimesugeShareKey(key: string): { showId: number; ep: number; kind: 'sub' | 'dub' } | null {
	const m = /^animesuge:(\d+):(\d+):(sub|dub)$/.exec(key);
	if (!m) return null;
	return { showId: Number(m[1]), ep: Number(m[2]), kind: m[3] as 'sub' | 'dub' };
}

export function animesugeCopies(showId: number, ep: number, avail: { sub: boolean; dub: boolean }): FileOption[] {
	const out: FileOption[] = [];
	if (avail.sub) {
		out.push({
			fid: -21,
			quality: '1080p',
			name: 'AnimeSuge · Japanese audio',
			size: '',
			source: 'AnimeSuge',
			audio: 'Japanese',
			shareKey: animesugeShareKey(showId, ep, 'sub')
		});
	}
	if (avail.dub) {
		out.push({
			fid: -22,
			quality: '1080p',
			name: 'AnimeSuge · English dub',
			size: '',
			source: 'AnimeSuge',
			audio: 'English',
			shareKey: animesugeShareKey(showId, ep, 'dub')
		});
	}
	return out;
}

export async function animesugeStream(shareKey: string, fresh = false): Promise<{ url: string; why: string }> {
	const parsed = parseAnimesugeShareKey(shareKey);
	if (!parsed) return { url: '', why: 'invalid AnimeSuge key' };
	const hit = streamCache.get(shareKey);
	if (!fresh && hit && hit.until > Date.now()) return { url: hit.url, why: '' };

	const eps = await animesugeEpisodes(parsed.showId);
	const dataIds = eps.get(parsed.ep);
	if (!dataIds) return { url: '', why: 'AnimeSuge does not have this episode' };
	const servers = await animesugeServers(dataIds);
	const linkId = parsed.kind === 'dub' ? servers.dub : servers.sub;
	if (!linkId) return { url: '', why: `AnimeSuge does not have ${parsed.kind} for this episode` };

	const em = await ajaxJson<{ result?: { url?: string } }>(`/ajax/server?get=${encodeURIComponent(linkId)}`);
	const embedUrl = em?.result?.url;
	if (!embedUrl) return { url: '', why: 'AnimeSuge did not return a player address' };

	const found = await electronMovyFind(embedUrl, undefined, 'animeembed', `${SITE}/`);
	if (!found.url) return { url: '', why: found.error || 'AnimeSuge did not return a video stream' };
	trustVideoHost(found.url, 'animesuge');
	streamCache.set(shareKey, { until: Date.now() + 10 * MINUTE, url: found.url });
	return { url: found.url, why: '' };
}
