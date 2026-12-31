/**
 * AnimeSuge (animesuge.cz): drop-in Aniwave-family anime source (AJAX search, episode list,
 * soft-sub + dub servers, films and series). Video playback resolves the megaplay.buzz embed
 * out of sight (electron/main.cjs, findOnAnimeEmbedNow) and relays the HLS.
 */
import type { FileOption } from '../showbox';
import { electronMovyFind } from '../electron-fetch';
import { trustVideoHost } from '../relayHosts';
import { noteNoAnswer } from '../noAnswer';
import { decodeText } from '../pageText';
import { looksLikeCheck, noteRefusal, REFUSING_STATUS, sourceFetch } from '../siteRefusals';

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
	/** Its number there, when the search says. */
	showId?: number;
}

const searchCache = new Map<string, { until: number; items: AnimesugeEntry[] }>();
const showInfoCache = new Map<string, { until: number; info: { id: number; start: string | null } | null }>();
/** An episode in its list: what its servers are asked by, and which audio it has (when the list says). */
type AnimesugeEpisode = { ids: string; sub?: boolean; dub?: boolean };
/** A title's episodes by number, and its number on MyAnimeList. */
type AnimesugeListing = { mal?: number; episodes: Map<number, AnimesugeEpisode> };
const epCache = new Map<number, { until: number; listing: AnimesugeListing }>();
const serverCache = new Map<string, { until: number; servers: { sub?: string; dub?: string } }>();
const streamCache = new Map<string, { until: number; url: string }>();

const readable = (s: string) => decodeText(s).replace(/&[a-z]+;/gi, '');

/** When it last answered: a search it fails while answering others fails by itself ("KONOSUBA" with any second word, 2026-12-15). */
let answeredAt = 0;

async function ajaxJson<T>(path: string, referer = `${SITE}/`): Promise<T | null> {
	try {
		const resp = await sourceFetch('AnimeSuge', `${SITE}${path}`, {
			headers: { 'User-Agent': UA, 'X-Requested-With': 'XMLHttpRequest', Referer: referer },
			timeout: 10_000
		});
		if (!resp.ok) {
			const thisSearch = resp.status >= 500 && path.startsWith('/ajax/anime/search') && Date.now() - answeredAt < 10 * MINUTE;
			if (BLOCKING.has(resp.status)) noteRefusal('AnimeSuge');
			else if (resp.status !== 404 && !thisSearch) noteNoAnswer('AnimeSuge');
			return null;
		}
		answeredAt = Date.now();
		const ct = resp.headers.get('content-type') ?? '';
		if (ct && !/json|javascript|text\/plain/i.test(ct)) {
			// A web page instead of an answer: the site's check page is a refusal, anything else
			// (an empty episode list's page) is only nothing found.
			if (looksLikeCheck(await resp.text().catch(() => ''))) noteRefusal('AnimeSuge');
			else noteNoAnswer('AnimeSuge');
			return null;
		}
		return (await resp.json()) as T;
	} catch {
		// A dropped connection or a slow answer isn't the site turning Catalog away: counting it as
		// one hid AnimeSuge for the next 10 minutes and sent a "refused" problem report (2026-12-11).
		noteNoAnswer('AnimeSuge');
		return null;
	}
}

export async function searchAnimesuge(query: string): Promise<AnimesugeEntry[]> {
	// A sign standing by itself ("KONOSUBA - God's blessing…") makes its search fail every time.
	const asked = query.replace(/(^|\s)[-–—+~<>()*"@]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
	const key = asked.toLowerCase();
	if (!key) return [];
	const hit = searchCache.get(key);
	if (hit && hit.until > Date.now()) return hit.items;
	const data = await ajaxJson<{ result?: { html?: string } }>(`/ajax/anime/search?keyword=${encodeURIComponent(asked)}`);
	if (!data) return [];
	const html = data.result?.html;
	if (typeof html !== 'string') {
		noteNoAnswer('AnimeSuge');
		return [];
	}
	const items: AnimesugeEntry[] = [];
	for (const chunk of html.split('<a class="item"').slice(1)) {
		const slug = chunk.match(/href="(?:https?:\/\/[^"/]+)?\/anime\/([^"/?#]+)"/)?.[1];
		const name = chunk.match(/class="name[^"]*"[^>]*>([^<]+)</)?.[1];
		if (!slug || !name) continue;
		const jp = chunk.match(/data-jp="([^"]*)"/)?.[1] ?? '';
		const meta = chunk.match(/class="(?:meta|info)"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? chunk;
		const yearMatch = meta.match(/\b(19\d{2}|20\d{2})\b/);
		const typeMatch = meta.match(/\b(TV[ _-]SPECIAL|TV|MOVIE|OVA|OAD|ONA|SPECIALS?)\b/i);
		items.push({
			slug,
			name: readable(name.trim()),
			jp: readable(jp.trim()),
			type: typeMatch ? typeMatch[1].toUpperCase() : '',
			year: yearMatch ? Number(yearMatch[1]) : null
		});
	}
	if (items.length) searchCache.set(key, { until: Date.now() + 6 * HOUR, items });
	else if (html.includes('class="item"')) noteNoAnswer('AnimeSuge');
	return items;
}

/**
 * Its search page, with everything of a name (the quick search above stops at five, without Attack on
 * Titan's first season). No years on it, so a film is still looked for with the quick one.
 */
export async function findAnimesuge(query: string): Promise<AnimesugeEntry[]> {
	const asked = query.replace(/\s+/g, ' ').trim();
	const key = `page|${asked.toLowerCase()}`;
	if (!asked) return [];
	const hit = searchCache.get(key);
	if (hit && hit.until > Date.now()) return hit.items;
	let html: string;
	try {
		const resp = await sourceFetch('AnimeSuge', `${SITE}/filter?keyword=${encodeURIComponent(asked)}`, { headers: { 'User-Agent': UA, Referer: `${SITE}/` }, timeout: 10_000 });
		if (!resp.ok) {
			if (BLOCKING.has(resp.status)) noteRefusal('AnimeSuge');
			else noteNoAnswer('AnimeSuge');
			return [];
		}
		html = await resp.text();
	} catch {
		noteNoAnswer('AnimeSuge');
		return [];
	}
	const items = html.split('<div class="item">').slice(1).flatMap((chunk): AnimesugeEntry[] => {
		const showId = Number(chunk.match(/data-tip="(\d+)"/)?.[1]);
		const slug = chunk.match(/href="[^"]*\/anime\/([^"/?#]+)/)?.[1];
		const [, jp, name] = chunk.match(/data-jp="([^"]*)"[^>]*>\s*([^<]+?)\s*</) ?? [];
		if (!showId || !slug || !name) return [];
		return [{ slug, showId, name: readable(name), jp: readable(jp.trim()), type: chunk.match(/class="type">\s*([^<]+?)\s*</)?.[1].toUpperCase() ?? '', year: null }];
	});
	if (items.length) searchCache.set(key, { until: Date.now() + 6 * HOUR, items });
	else if (looksLikeCheck(html)) noteRefusal('AnimeSuge');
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
		const resp = await sourceFetch('AnimeSuge', `${SITE}/anime/${slug}`, {
			headers: { 'User-Agent': UA, Referer: `${SITE}/` },
			timeout: 10_000
		});
		if (!resp.ok) {
			if (BLOCKING.has(resp.status)) noteRefusal('AnimeSuge');
			else if (resp.status !== 404) noteNoAnswer('AnimeSuge');
			return null;
		}
		const html = await resp.text();
		const id = Number(html.match(/data-id="(\d+)"/)?.[1] ?? 0) || null;
		const info = id ? { id, start: parseAiredDate(html) } : null;
		if (info) showInfoCache.set(slug, { until: Date.now() + 7 * 24 * HOUR, info });
		else noteNoAnswer('AnimeSuge');
		return info;
	} catch {
		// A dropped connection or a slow answer isn't the site turning Catalog away: counting it as
		// one hid AnimeSuge for the next 10 minutes and sent a "refused" problem report (2026-12-11).
		noteNoAnswer('AnimeSuge');
		return null;
	}
}

export async function animesugeShowId(slug: string): Promise<number | null> {
	return (await animesugeShowInfo(slug))?.id ?? null;
}

export async function animesugeListing(showId: number): Promise<AnimesugeListing> {
	const hit = epCache.get(showId);
	if (hit && hit.until > Date.now()) return hit.listing;
	const data = await ajaxJson<{ result?: string }>(`/ajax/episode/list/${showId}`);
	const listing: AnimesugeListing = { episodes: new Map() };
	const { episodes } = listing;
	if (!data?.result) return listing;
	for (const [tag] of data.result.matchAll(/<[^>]*\bdata-ids="[^"]+"[^>]*>/g)) {
		const said = (name: string) => tag.match(new RegExp(`\\bdata-${name}="([^"]*)"`))?.[1];
		// The number is its "slug"; "num" has the episode's name there now. Read as the number, it left
		// every show on AnimeSuge without a single episode (2026-12-14).
		const number = [said('slug'), said('num')].find((value) => value && /^\d+$/.test(value));
		const ids = said('ids');
		if (!number || !ids) continue;
		const has = (kind: 'sub' | 'dub') => (said(kind) === undefined ? undefined : said(kind) === '1');
		episodes.set(Number(number), { ids, sub: has('sub'), dub: has('dub') });
		listing.mal ??= Number(said('mal')) || undefined;
	}
	if (!episodes.size) {
		const singles = [...data.result.matchAll(/data-ids="([^"]+)"/g)];
		if (singles.length === 1 && !data.result.includes('data-num=')) episodes.set(1, { ids: singles[0][1] });
		else noteNoAnswer('AnimeSuge');
	}
	if (episodes.size) epCache.set(showId, { until: Date.now() + 6 * HOUR, listing });
	return listing;
}

/** Its episodes by number, with what their servers are asked by. */
export async function animesugeEpisodes(showId: number): Promise<Map<number, string>> {
	return new Map([...(await animesugeListing(showId)).episodes].map(([number, { ids }]) => [number, ids]));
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
	if (servers.sub || servers.dub) serverCache.set(dataIds, { until: Date.now() + 6 * HOUR, servers });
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

export function animesugeCopies(showId: number, ep: number, avail: { sub: boolean; dub: boolean }, parts = 1): FileOption[] {
	const out: FileOption[] = [];
	const multi = parts > 1 ? { part: ep } : {};
	if (avail.sub) {
		out.push({
			fid: -21,
			quality: '1080p',
			name: parts > 1 ? `AnimeSuge · Part ${ep} · Japanese audio` : 'AnimeSuge · Japanese audio',
			size: '',
			source: 'AnimeSuge',
			audio: 'Japanese',
			shareKey: animesugeShareKey(showId, ep, 'sub'),
			...multi
		});
	}
	if (avail.dub) {
		out.push({
			fid: -22,
			quality: '1080p',
			name: parts > 1 ? `AnimeSuge · Part ${ep} · English dub` : 'AnimeSuge · English dub',
			size: '',
			source: 'AnimeSuge',
			audio: 'English',
			shareKey: animesugeShareKey(showId, ep, 'dub'),
			...multi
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

	const found = await electronMovyFind(embedUrl, AbortSignal.timeout(30_000), 'animeembed', `${SITE}/`).catch(() => ({ url: '', error: 'timed out' }));
	if (!found.url) return { url: '', why: found.error || 'AnimeSuge did not return a video stream' };
	trustVideoHost(found.url, 'animesuge');
	streamCache.set(shareKey, { until: Date.now() + 10 * MINUTE, url: found.url });
	return { url: found.url, why: '' };
}
