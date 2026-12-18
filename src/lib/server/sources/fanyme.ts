import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ANIEMBED_PLAYER, fanymeListing, fanymePlayer, fanymeShareKey, FANYME_ORIGIN, flixCloudChoice } from '../../fanyme';
import type { FileOption } from '../showbox';
import type { Release } from './specials';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { noAnswerSince, noteNoAnswer } from '../noAnswer';
import { answeredAgain, checkRefusal, sourceFetch } from '../siteRefusals';
import { trustVideoHost } from '../relayHosts';
import { playerPlaylist } from './playerPlaylist';

const FANYME_LOG = join(tmpdir(), 'catalog-source-debug.log');
function fLog(msg: string): void {
	try { appendFileSync(FANYME_LOG, `${new Date().toISOString()} [fanyme] ${msg}\n`); } catch {}
}

export type FanymeEntry = {
	slug: string;
	title: string;
	originName?: string;
	type: string;
	year: number;
	episodesCount: number;
};
type FanymeEpisode = {
	number: number;
	slug: string;
	servers?: { subType?: string; embedUrl?: string }[];
};
type Listing = {
	slug: string;
	episodes: FanymeEpisode[];
	alternativeTitles?: string[];
	anilistId?: number;
	malId?: number;
	relatedEntries?: { slug: string; relation: string; type: string }[];
};
const validSlug = (slug: unknown): slug is string => typeof slug === 'string' && /^[a-z0-9-]{1,180}$/.test(slug);
const waiting = new Map<string, Promise<unknown>>();

/** Read the serialized Next.js data without evaluating the page's scripts. */
function pageData(html: string): string {
	const chunks: string[] = [];
	for (const block of html.matchAll(/self\.__next_f\.push\((\[.*?\])\)<\/script>/g)) {
		try {
			const [kind, data] = JSON.parse(block[1]);
			if (kind === 1 && typeof data === 'string') chunks.push(data);
		} catch { /* An unrelated inline script is not page data. */ }
	}
	return chunks.join('');
}

function prop<T>(data: string, name: string, opening: '[' | '{' | 'number'): T | null {
	const marker = `"${name}":`;
	const at = data.indexOf(marker);
	if (at < 0) return null;
	const start = at + marker.length;
	if (opening === 'number') {
		const value = data.slice(start).match(/^\d+(?=[,}])/);
		return value ? JSON.parse(value[0]) as T : null;
	}
	if (data[start] !== opening) return null;
	let depth = 0;
	let quoted = false;
	for (let i = start; i < data.length; i++) {
		const char = data[i];
		if (quoted && char === '\\') { i++; continue; }
		if (char === '"') quoted = !quoted;
		if (quoted) continue;
		if (char === '[' || char === '{') depth++;
		if (char === ']' || char === '}') depth--;
		if (!depth) {
			try { return JSON.parse(data.slice(start, i + 1)) as T; } catch { return null; }
		}
	}
	return null;
}

async function read<T>(path: string, parse: (page: string) => T | null): Promise<T | null> {
	const key = `fanyme-v4|${path}`;
	const kept = getOrderCache(key);
	if (kept && Date.now() - kept.at < 30 * 60_000) return kept.value as T;
	const already = waiting.get(key);
	if (already) return already as Promise<T | null>;
	const request = (async () => {
		try {
			const response = await sourceFetch('Fanyme', FANYME_ORIGIN + path, { timeout: 6000 });
			if (await checkRefusal('Fanyme', response)) return null;
			if (response.ok && new URL(response.url || FANYME_ORIGIN).origin === FANYME_ORIGIN) {
				const html = await response.text();
				const since = Date.now();
				const result = parse(html);
				if (result !== null) {
					answeredAgain('Fanyme');
					if (!noAnswerSince('Fanyme', since)) saveOrderCache(key, result, Date.now());
					return result;
				}
			}
		} catch { /* Retry transport failures and unexpected page formats. */ }
		noteNoAnswer('Fanyme');
		return null;
	})().finally(() => waiting.delete(key));
	waiting.set(key, request);
	return request;
}

export async function searchFanyme(title: string): Promise<FanymeEntry[]> {
	const search = (page: number) => read(`/catalog/all?search=${encodeURIComponent(title)}&page=${page}`, html => {
		const data = pageData(html);
		const items = prop<FanymeEntry[]>(data, 'items', '[');
		const current = prop<number>(data, 'currentPage', 'number');
		const totalPages = prop<number>(data, 'totalPages', 'number');
		if (!Array.isArray(items) || current !== page || totalPages === null) return null;
		if (!totalPages && items.length) return null;
		const valid = items.filter(e => validSlug(e?.slug) && typeof e.title === 'string' &&
			(e.originName == null || typeof e.originName === 'string') && typeof e.type === 'string' &&
			Number.isInteger(e.year) && Number.isInteger(e.episodesCount));
		if (valid.length !== items.length) noteNoAnswer('Fanyme');
		return { totalPages, items: valid };
	});
	// (Best matches first: past three pages there's only what shares a word.)
	const first = await search(1);
	if (!first) return [];
	const more = await Promise.all([2, 3].filter(page => page <= first.totalPages).map(search));
	return [...first.items, ...more.flatMap(page => page?.items ?? [])];
}

function release(entry: FanymeEntry) {
	return read(`/anime/${entry.slug}`, html => {
		const show = prop<Listing>(pageData(html), 'anime', '{');
		return show?.slug === entry.slug && Array.isArray(show.episodes) && show.episodes.some(e => validSlug(e?.slug)) ? show : null;
	});
}

export async function fanymeAliases(entry: FanymeEntry): Promise<string[]> {
	const listing = await release(entry);
	return Array.isArray(listing?.alternativeTitles) ? listing.alternativeTitles.filter(name => typeof name === 'string') : [];
}

/** What it is, to tell whether another site's special is the same one (specials.ts). */
export async function fanymeRelease(entry: FanymeEntry): Promise<Release> {
	const listing = await release(entry);
	const number = (value: unknown) => (Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : undefined);
	return {
		mal: number(listing?.malId),
		anilist: number(listing?.anilistId),
		names: [entry.title, entry.originName ?? '', ...await fanymeAliases(entry)].filter(Boolean),
		year: entry.year || null,
		film: /^movie$/i.test(entry.type.trim()),
		count: entry.episodesCount
	};
}

export async function fanymeRelations(entry: FanymeEntry) {
	const related = (await release(entry))?.relatedEntries;
	return Array.isArray(related) ? related.filter(e => validSlug(e?.slug)) : [];
}

function episodePage(release: string, slug: string) {
	return read(`/anime/${release}/episode/${slug}`, html => {
		const show = prop<Listing>(pageData(html), 'initialAnime', '{');
		if (show?.slug !== release || !Array.isArray(show.episodes)) return null;
		const episodes = show.episodes.filter(e => Number.isInteger(e?.number) && e.number >= 0 && validSlug(e.slug) && Array.isArray(e.servers));
		if (!episodes.some(e => e.slug === slug && e.servers?.length)) return null;
		if (episodes.length !== show.episodes.length) noteNoAnswer('Fanyme');
		return { episodes, anilistId: show.anilistId };
	});
}

function episodeFiles(release: string, episode: FanymeEpisode, anilistId?: number) {
	const files: FileOption[] = [];
	for (const lang of ['sub', 'dub'] as const) {
		const server = episode.servers?.find(option => option?.subType === lang.toUpperCase() && flixCloudChoice(option.embedUrl, lang));
		const player = flixCloudChoice(server?.embedUrl, lang);
		const alternate = episode.servers?.some(option => {
			if (option?.subType !== lang.toUpperCase() || !option.embedUrl) return false;
			const match = ANIEMBED_PLAYER.exec(option.embedUrl);
			return match && Number(match[1]) === anilistId && Number(match[2]) === episode.number && match[3] === lang;
		});
		if (!player && !alternate) continue;
		const audio = lang === 'dub' ? 'English' : 'Japanese';
		files.push({ fid: lang === 'dub' ? -63 : -61, source: 'Fanyme', audio, quality: 'HD', size: '', name: `Fanyme · ${audio} audio`,
			shareKey: player ? fanymeShareKey(release, episode.slug, player, lang) :
				`fanyme:aniembed:${release}:${episode.slug}:${anilistId}:${episode.number}:${lang}` });
	}
	return files;
}

export async function resolveFanymeListing(key: string) {
	const listed = fanymeListing(key);
	if (!listed) return [];
	const page = await episodePage(listed.release, listed.episode);
	const selected = page?.episodes.find(e => e.slug === listed.episode);
	return selected ? episodeFiles(listed.release, selected, page?.anilistId) : [];
}

export async function fanymeEpisodesFor(entry: FanymeEntry): Promise<Map<number, FileOption[]>> {
	const result = new Map<number, FileOption[]>();
	const listing = await release(entry);
	const first = listing?.episodes.find(e => validSlug(e?.slug))?.slug;
	if (!listing || !first) return result;
	const page = await episodePage(entry.slug, first);
	if (!page) return result;
	const listed = new Map(listing.episodes.filter(e => validSlug(e?.slug)).map(e => [e.slug, e.number]));
	for (const episode of page.episodes) {
		const { number, slug } = episode;
		if (result.has(number)) continue;
		if (listed.get(slug) !== number) {
			noteNoAnswer('Fanyme');
			continue;
		}
		const files = episodeFiles(entry.slug, episode, page.anilistId);
		// Long releases populate servers only for a window around the requested episode.
		if (!episode.servers?.length && slug !== first) {
			files.push({ fid: -61, source: 'Fanyme', quality: 'HD', size: '', name: 'Fanyme · check audio',
				shareKey: `fanyme:listed:${entry.slug}:${slug}` });
		}
		if (files.length) result.set(number, files);
	}
	// (Not by how many there will be, nor how many can be played: a show still coming out, or on players
	// Catalog can't use, was never finished and was looked up again every time.)
	if (page.episodes.length < listed.size) noteNoAnswer('Fanyme');
	return result;
}

/* ------------------------------------------------ stream from FlixCloud */

const FANYME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
export const FANYME_HEADERS = { 'User-Agent': FANYME_UA, Referer: 'https://flixcloud.cc/', Origin: 'https://flixcloud.cc' };
const streamCache = new Map<string, { until: number; url: string; key: string }>();
const asking = new Map<string, Promise<{ url: string; why: string; key?: string }>>();
const MINUTE = 60_000;

export function parseFanymeShareKey(shareKey: string): boolean {
	return shareKey.startsWith('fanyme:');
}

export async function fanymeStream(shareKey: string, refresh = false): Promise<{ url: string; why: string; key?: string }> {
	const kept = streamCache.get(shareKey);
	if (kept && !refresh && Date.now() < kept.until) return { url: kept.url, why: '', key: kept.key };
	const under = asking.get(shareKey);
	if (under) return under;
	const result = resolveFanymeStream(shareKey);
	asking.set(shareKey, result);
	return result;
}

async function resolveFanymeStream(shareKey: string): Promise<{ url: string; why: string; key?: string }> {
	fLog(`resolveFanymeStream ${shareKey}`);
	try {
		let embedUrl: string | undefined;
		const info = fanymePlayer(shareKey);
		fLog(`fanymePlayer result: ${JSON.stringify(info)}`);
		if (info && 'player' in info && info.player) {
			embedUrl = info.player;
		} else if (fanymeListing(shareKey)) {
			fLog(`resolving listing for ${shareKey}`);
			const files = await resolveFanymeListing(shareKey);
			fLog(`listing resolved: ${files.length} files`);
			if (files.length && files[0].shareKey) {
				const resolved = fanymePlayer(files[0].shareKey);
				fLog(`resolved player: ${JSON.stringify(resolved)}`);
				if (resolved && 'player' in resolved && resolved.player) embedUrl = resolved.player;
			}
		}
		if (!embedUrl) {
			fLog(`no embed URL found for ${shareKey}`);
			return { url: '', why: 'No player URL for this Fanyme entry' };
		}
		fLog(`opening playerPlaylist for ${embedUrl}`);
		let result = await playerPlaylist(embedUrl, 'flixcloud', FANYME_HEADERS, AbortSignal.timeout(30_000));
		fLog(`playerPlaylist result: url=${result.url || '(none)'} error=${result.error || '(none)'}`);
		if (!result.url && result.error === 'embed not found') {
			const parts = /^fanyme:episode:([a-z0-9-]+):([a-z0-9-]+):/.exec(shareKey);
			if (parts) {
				fLog(`embed 404, re-fetching Fanyme page for ${parts[1]}/${parts[2]}`);
				const page = await episodePage(parts[1], parts[2]);
				const ep = page?.episodes.find(e => e.slug === parts[2]);
				const lang = shareKey.endsWith(':dub') ? 'dub' : 'sub';
				const server = ep?.servers?.find(o => o?.subType === lang.toUpperCase() && flixCloudChoice(o.embedUrl, lang));
				const freshUrl = flixCloudChoice(server?.embedUrl, lang);
				if (freshUrl && freshUrl !== embedUrl) {
					fLog(`fresh embed URL: ${freshUrl}`);
					result = await playerPlaylist(freshUrl, 'flixcloud', FANYME_HEADERS, AbortSignal.timeout(30_000));
					fLog(`retry playerPlaylist result: url=${result.url || '(none)'} error=${result.error || '(none)'}`);
				} else {
					fLog(`no fresh embed URL (same or missing)`);
				}
			}
		}
		if (result.url) {
			trustVideoHost(result.url, 'flixcloud');
			const key = result.key ?? '';
			streamCache.set(shareKey, { until: Date.now() + 15 * MINUTE, url: result.url, key });
			return { url: result.url, why: '', key };
		}
		return { url: '', why: result.error || 'FlixCloud did not return a readable playlist' };
	} finally {
		asking.delete(shareKey);
	}
}
