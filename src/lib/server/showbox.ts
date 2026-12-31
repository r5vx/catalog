import { febboxListing, FebboxRefused } from './febboxList';
export { FebboxRefused };
import { sourceFetch, hurryRead, refusedLately } from './siteRefusals';
import { electronFetch, electronGetVideoUrl } from './electron-fetch';
import { withoutQualifier } from './metadata/types';
import { expandedSeriesName } from '../release';
import { onFebboxAccountChange } from './settings';
import { accountsToUse, noteHeldBack, type FebboxAccount } from './febboxAccounts';
import { isHevcName, isImaxCopy, movieCut } from '../watch';
import { febboxLinkEnds, keepShowboxPlaylist } from './showboxKept';

// (showbox.media sends everything to www. since 2026-12; the search box's POST lost its words
// on that redirect, so the www. address is asked straight away.)
const BASE = 'https://www.showbox.media';

/*
 * While Showbox's site is behind Cloudflare's check, every lookup is one of its pages read in a
 * hidden window, one at a time (siteRefusals.ts). Answers that don't change are kept so the title
 * page's check and the Watch that follows don't read the same pages twice: a search for 15
 * minutes, a film's id and its Febbox share link for a day.
 */
const searchKept = new Map<string, { results: ShowboxResult[]; at: number }>();
const slugKept = new Map<string, number>();
const linkKept = new Map<string, { link: string; at: number }>();
/** One lookup's share of whether Showbox stayed silent (rather than answered "nothing"). */
export type ShowboxAsk = { silent: boolean };
/** A shared lookup's watchers and whether it has stayed silent at any point, so late joiners hear of it too. */
type Asked = { watchers: Set<ShowboxAsk>; silent: boolean };
type Shared<T> = Asked & { work: Promise<T> };
const searchAsking = new Map<string, Shared<ShowboxResult[]>>();
const slugAsking = new Map<string, Shared<number>>();
const linkAsking = new Map<string, Shared<string | null>>();
const SEARCH_KEEP = 15 * 60_000;
const LINK_KEEP = 24 * 60 * 60_000;

let cachedUp: boolean | null = null;
let cachedAt = 0;

const streamCache = new Map<number, { url: string; debug: string; ts: number }>();
const streamInFlight = new Map<number, Promise<{ url: string | null; debug?: string }>>();
/** Files Febbox said are gone from their share ("No fid"): not asked for again for ten minutes. */
const deadFiles = new Map<string, number>();
const DEAD_FILE_TTL = 10 * 60_000;
const deadKey = (shareKey: string, fid: number) => `${shareKey}|${fid}`;
function rememberDeadFile(shareKey: string, fid: number) {
	if (deadFiles.size > 300) deadFiles.clear();
	deadFiles.set(deadKey(shareKey, fid), Date.now() + DEAD_FILE_TTL);
}
function deadFile(shareKey: string, fid: number): boolean {
	const key = deadKey(shareKey, fid);
	const until = deadFiles.get(key);
	if (!until) return false;
	if (Date.now() < until) return true;
	deadFiles.delete(key);
	return false;
}
/** Whether Febbox said lately that this Showbox file is gone ("No fid"), for the resolver's list. */
export function deadShowboxFile(shareKey: string, fid: number): boolean {
	return deadFile(shareKey, fid);
}
const STREAM_CACHE_TTL = 15 * 60 * 1000;
/**
 * A link lasts four hours (its `t=`), and is used again for the first of them, so whatever starts on
 * it has three left: the next episode, downloaded ahead from halfway through this one, then starts
 * on the link its playlists came with. One held to 360p is asked for again sooner.
 */
const linkStillGood = (kept: { url: string; ts: number }) => {
	const age = Date.now() - kept.ts;
	if (age < STREAM_CACHE_TTL) return true;
	const ends = febboxLinkEnds(kept.url);
	return !heldTo360p(kept.url) && ends !== null && ends - Date.now() > 3 * 60 * 60 * 1000;
};

export function invalidateStreamCache(fid: number) {
	streamCache.delete(fid);
	// A file Febbox said is gone ("No fid") stays noted for its ten minutes: refreshing its link
	// asks the same dead file again and stalls the copy switch.
}
// Another account's links (360p when its allowance was used up) aren't this one's.
onFebboxAccountChange(() => {
	streamCache.clear();
	deadFiles.clear();
});

export async function isShowboxUp(): Promise<boolean> {
	if (cachedUp !== null && Date.now() - cachedAt < 60_000) return cachedUp;
	try {
		const resp = await fetch(BASE, {
			method: 'HEAD',
			signal: AbortSignal.timeout(5000)
		});
		cachedUp = resp.ok;
	} catch {
		cachedUp = false;
	}
	cachedAt = Date.now();
	return cachedUp;
}

export interface ShowboxResult {
	id: number;
	type: 'movie' | 'tv';
	title: string;
	posterUrl: string;
	info: string;
	slug?: string;
}

/**
 * When Showbox doesn't answer (nothing in time, or an error of its own): finding nothing then doesn't mean it hasn't
 * got the title. (Its security check is another matter: siteRefusals.ts.) Marked on the lookup's own watchers, so
 * another title's Showbox failure at the same moment isn't mistaken for this one's.
 */
const silent = (answer: Response) =>
	answer.headers.get('x-catalog-busy') === '1' ||
	(answer.status >= 500 && (answer.status !== 503 || !refusedLately('Showbox')));
const markSilent = (asked?: Asked) => {
	if (!asked) return;
	asked.silent = true;
	for (const one of asked.watchers) one.silent = true;
};

async function rawSearch(keyword: string, asked?: Asked): Promise<ShowboxResult[]> {
	try {
		// (Through the desktop app's session once the site refuses and its check was passed by hand: siteRefusals.ts.)
		const resp = await sourceFetch('Showbox', `${BASE}/search/autocomplate2`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: `keyword=${encodeURIComponent(keyword)}`
		});

		if (silent(resp)) markSilent(asked);
		if (!resp.ok) return [];

		const html = await resp.text();
		const results: ShowboxResult[] = [];
		const linkPattern = /<a\s+href="\/(?<kind>tv|movie)\/detail\/(?<id>\d+)"[\s\S]*?<\/a>/g;

		for (const match of html.matchAll(linkPattern)) {
			const kind = match.groups!.kind as 'tv' | 'movie';
			const id = Number(match.groups!.id);
			const block = match[0];

			const titleMatch = block.match(/class="film-name"[^>]*>([^<]+)/);
			const posterMatch = block.match(/src="([^"]+)"/);
			const infoMatch = block.match(/class="film-infor"[^>]*>([\s\S]*?)<\/div>/);

			const infoText = infoMatch
				? infoMatch[1]
						.replace(/<[^>]+>/g, ' ')
						.replace(/\s+/g, ' ')
						.trim()
				: '';

			results.push({
				id,
				type: kind,
				title: titleMatch?.[1]?.trim() ?? '',
				posterUrl: posterMatch?.[1] ?? '',
				info: infoText
			});
		}

		return results;
	} catch {
		markSilent(asked);
		return [];
	}
}

async function rawSearchPage(keyword: string, asked?: Asked): Promise<ShowboxResult[]> {
	try {
		const resp = await sourceFetch('Showbox', `${BASE}/search?keyword=${encodeURIComponent(keyword)}`, {
			headers: {
				'User-Agent':
					'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
				Accept: 'text/html'
			}
		});
		if (silent(resp)) markSilent(asked);
		if (!resp.ok) return [];

		const html = await resp.text();
		const results: ShowboxResult[] = [];
		const itemPattern = /<div class="flw-item">([\s\S]*?)<div class="clearfix"><\/div>/g;

		for (const match of html.matchAll(itemPattern)) {
			const block = match[1];
			const linkMatch = block.match(/href="\/(movie|tv)\/(m|t)-([^"]+)"/);
			if (!linkMatch) continue;

			const kind = linkMatch[1] as 'movie' | 'tv';
			const slug = `${linkMatch[2]}-${linkMatch[3]}`;

			const titleMatch = block.match(/class="film-name"[^>]*>\s*<a[^>]*>([^<]+)<\/a>/);
			const posterMatch = block.match(/class="film-poster-img"[^>]*\bsrc="([^"]+)"/);
			const infoItems: string[] = [];
			for (const m of block.matchAll(/class="fdi-item"[^>]*>([^<]+)<\/span>/g)) {
				infoItems.push(m[1].trim());
			}

			results.push({
				id: 0,
				type: kind,
				title: titleMatch?.[1]?.trim() ?? '',
				posterUrl: posterMatch?.[1] ?? '',
				info: infoItems.join(' '),
				slug
			});
		}

		return results;
	} catch {
		markSilent(asked);
		return [];
	}
}

export async function resolveSlugId(slug: string, type: 'movie' | 'tv', watcher?: ShowboxAsk): Promise<number> {
	const key = `${type}/${slug}`;
	const kept = slugKept.get(key);
	if (kept) return kept;
	return shared(slugAsking, key, async (asked) => {
		const id = await askSlugId(slug, type, asked);
		if (id) {
			if (slugKept.size >= 500) slugKept.delete(slugKept.keys().next().value!);
			slugKept.set(key, id);
		}
		return id;
	}, watcher);
}

/** A lookup already under way for the same thing (the title page's read-ahead, then Watch) is joined. */
function shared<T>(asking: Map<string, Shared<T>>, key: string, ask: (asked: Asked) => Promise<T>, watcher?: ShowboxAsk): Promise<T> {
	let entry = asking.get(key);
	if (!entry) {
		const watchers = new Set<ShowboxAsk>();
		if (watcher) watchers.add(watcher);
		const created = { watchers, silent: false } as Shared<T>;
		entry = created;
		asking.set(key, created);
		created.work = ask(created).finally(() => {
			if (asking.get(key) === created) asking.delete(key);
		});
	} else if (watcher) {
		entry.watchers.add(watcher);
		if (entry.silent) watcher.silent = true;
	}
	return entry.work;
}

async function askSlugId(slug: string, type: 'movie' | 'tv', asked?: Asked): Promise<number> {
	try {
		const resp = await sourceFetch('Showbox', `${BASE}/${type}/${slug}`, {
			headers: {
				'User-Agent':
					'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
				Accept: 'text/html'
			}
		});
		if (silent(resp)) markSilent(asked);
		if (!resp.ok) return 0;

		const html = await resp.text();
		const detailMatch = html.match(/\/(movie|tv)\/detail\/(\d+)/);
		if (detailMatch) return Number(detailMatch[2]);

		const dataIdMatch = html.match(/data-id="(\d+)"[^>]*data-type="/);
		if (dataIdMatch) return Number(dataIdMatch[1]);

		return 0;
	} catch {
		markSilent(asked);
		return 0;
	}
}

function searchRelevance(title: string, query: string): number {
	const t = title.toLowerCase().replace(/['']/g, '');
	const q = query.toLowerCase();
	if (t === q) return 100;
	if (t.startsWith(q + ' ') || t.startsWith(q + ':') || t.startsWith(q + "'")) return 90;
	if (t.startsWith(q)) return 85;
	const wordBoundary = new RegExp(`(^|[\\s:''"])${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[\\s:''"])`, 'i');
	if (wordBoundary.test(title)) return 70;
	if (t.includes(q)) return 50;
	return 10;
}

/** The search for a title on screen goes before the background ones (main.cjs readSitePage). */
export function hurryShowboxSearch(query: string): void {
	hurryRead(`${BASE}/search?keyword=${encodeURIComponent(withoutQualifier(query))}`);
}

export async function searchShowbox(query: string, watcher?: ShowboxAsk): Promise<ShowboxResult[]> {
	const key = withoutQualifier(query).toLowerCase();
	const kept = searchKept.get(key);
	if (kept && Date.now() - kept.at < SEARCH_KEEP) return kept.results.map((r) => ({ ...r }));
	if (kept) searchKept.delete(key);
	const results = await shared(searchAsking, key, async (asked) => {
		const found = await askShowbox(query, asked);
		if (found.length) {
			if (searchKept.size >= 200) searchKept.delete(searchKept.keys().next().value!);
			searchKept.set(key, { results: found.map((r) => ({ ...r })), at: Date.now() });
		}
		return found;
	}, watcher);
	return results.map((r) => ({ ...r }));
}

async function askShowbox(query: string, asked?: Asked): Promise<ShowboxResult[]> {
	query = withoutQualifier(query);
	const seenTitles = new Set<string>();
	const merged: ShowboxResult[] = [];
	const addResults = (rs: ShowboxResult[]) => {
		for (const r of rs) {
			const key = r.title.toLowerCase();
			if (seenTitles.has(key)) continue;
			seenTitles.add(key);
			merged.push(r);
		}
	};

	const [autocomplete, page] = await Promise.all([
		rawSearch(query, asked),
		rawSearchPage(query, asked)
	]);
	addResults(autocomplete);
	addResults(page);

	if (merged.length > 0) return sortByRelevance(merged, query);

	// Nothing for the whole name: parts of it, all asked at once (one after another made a
	// missing title's check slow), the first in this order that finds anything wins.
	const tries: string[] = [];
	if (query.includes(':') || query.includes(' - ')) {
		tries.push(...query.split(/[:–—]\s*/).map((s) => s.trim()).filter(Boolean));
	}
	const words = query.split(/\s+/).filter((w) => w.length > 0);
	if (words.length > 1) {
		if (words.length > 2) {
			tries.push(words.slice(1).join(' '));
			tries.push(words.slice(0, -1).join(' '));
		}
		if (words.length > 3) tries.push(words.slice(0, 3).join(' '));
		tries.push(words.slice(0, 2).join(' '));
		if (words.length > 2) tries.push(words.slice(-2).join(' '));
	}
	const answers = await Promise.all(tries.map((one) => rawSearch(one, asked)));
	for (const answer of answers) {
		addResults(answer);
		if (merged.length > 0) return sortByRelevance(merged, query);
	}

	return [];
}

function sortByRelevance(results: ShowboxResult[], query: string): ShowboxResult[] {
	return results.sort((a, b) => searchRelevance(b.title, query) - searchRelevance(a.title, query));
}

export async function getFebboxLink(id: number, type: 'movie' | 'tv', watcher?: ShowboxAsk): Promise<string | null> {
	const typeNum = type === 'movie' ? 1 : 2;
	const kept = linkKept.get(`${type}/${id}`);
	if (kept && Date.now() - kept.at < LINK_KEEP) return kept.link;
	if (kept) linkKept.delete(`${type}/${id}`);
	return shared(linkAsking, `${type}/${id}`, (asked) => askFebboxLink(id, type, typeNum, asked), watcher);
}

async function askFebboxLink(id: number, type: 'movie' | 'tv', typeNum: number, asked?: Asked): Promise<string | null> {
	try {
		const response = await sourceFetch('Showbox', `${BASE}/index/share_link?id=${id}&type=${typeNum}`);
		if (silent(response)) markSilent(asked);
		if (!response.ok) return null;
		const text = await response.text();
		const link = shareLinkIn(text);
		if (link) {
			if (linkKept.size >= 500) linkKept.delete(linkKept.keys().next().value!);
			linkKept.set(`${type}/${id}`, { link, at: Date.now() });
		}
		return link;
	} catch {
		markSilent(asked);
		return null;
	}
}

/**
 * The Febbox share link in share_link's answer: its JSON, or (read as a page in a window) the
 * page's text, where the JSON may sit inside the browser's own JSON viewer.
 */
function shareLinkIn(text: string): string | null {
	try {
		const data = JSON.parse(text) as { data?: { link?: string } };
		if (data?.data?.link) return data.data.link;
	} catch {
		// Not bare JSON: looked for below.
	}
	const found = text.match(/https?:\\?\/\\?\/(?:www\.)?feb(?:box|cloud)\.com\\?\/share\\?\/[A-Za-z0-9_-]+/);
	return found ? found[0].replace(/\\\//g, '/') : null;
}

export interface FebboxFile {
	fid: number;
	name: string;
	size: string;
	isDir: boolean;
	parentId: number;
}

export function extractShareKey(url: string): string | null {
	const m = url.match(/\/share\/([A-Za-z0-9_\-]+)/);
	return m?.[1] ?? null;
}

/**
 * A folder's files. Through the one gate every Febbox listing goes through (febboxList.ts: one at
 * a time, rests after a refusal, recent listings reused). Throws `FebboxRefused` when Febbox won't
 * list it right now and none was kept — callers must not take that as "no files".
 */
export async function listFebboxFiles(
	shareUrl: string,
	parentId = 0
): Promise<FebboxFile[]> {
	const key = extractShareKey(shareUrl);
	if (!key) return [];
	const list = await febboxListing(key, parentId, {
		'User-Agent':
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
		Referer: 'https://www.febcloud.com/'
	});
	return list.map((f: Record<string, unknown>) => ({
		fid: Number(f.fid),
		name: String(f.file_name ?? ''),
		size: String(f.file_size ?? ''),
		// Febbox sent 1 until 2026-10-21, then "1": every season folder read as a file, and every
		// show lost its Showbox episodes. Either is taken.
		isDir: Number(f.is_dir) === 1,
		parentId: Number(f.parent_id ?? 0)
	}));
}

export interface FileOption {
	fid: number;
	quality: string;
	name: string;
	size: string;
	/** Where the file comes from, when it isn't Showbox ("Aniwave"). */
	source?: string;
	/** What another source's file plays from (`aniwave:<id>:<episode>:<ssub|dub>`). */
	shareKey?: string;
	/** "Japanese" or "English", when the source says. */
	audio?: string;
	/** Listed by ID, still waiting for a provider answer on this title. */
	pendingLink?: boolean;
	/** An upload that plays when nothing else is left (uploadsLast()). */
	lastResort?: boolean;
	/** A candidate track to verify before it appears in Sources. */
	unverifiedAudio?: boolean;
	/** The language of a copy in the film's usual sound (no dub, so no `audio`), when the source says. Only for the player's list. */
	language?: string;
	/** A movie cut worked out from its measured length when the file name has no explicit tag. */
	cut?: string;
	/** English subtitles are part of the picture: Catalog's own aren't switched on over them. */
	burnedIn?: boolean;
	/** HEVC video, which not every TV or computer can play: skipped where it can't. */
	hevc?: boolean;
	/** One part of a film told in parts (Memories' 1..3 on the anime sites); absent for a whole-film copy. */
	part?: number;
}

export interface EpisodeInfo {
	season: number;
	episode: number;
	files: FileOption[];
}

const EP_PATTERN = /[Ss](\d{1,2})[Ee](\d{1,3})/;
/** An episode number without a season, for files in a season folder. */
const EP_ONLY = /(?:\s-\s|\b(?:E|EP|Episode)\s?)(\d{1,3})(?:v\d)?(?=[\s._\-\[(]|$)/i;
const QUALITY_PATTERN = /(\d{3,4}p)/i;
const EXPLICIT_CAM = /\b(?:hd-?cam|cam-?rip|hd-?ts|telesync|telecine|workprint|dvdscr|screener)\b/i;
const SHORT_CAM = /[\s._\-\[(](?:cam|ts|tc|wp|scr|r5|r6)(?=[\s._\-\])]|$)/i;
const DISC_RIP = /\b(?:remux|blu-?ray|bdrip|brrip|uhd)\b/i;
const WEB_RIP = /\b(?:web-?dl|web-?rip|hdrip|amzn|nf|dsnp|atvp|hmax)\b/i;

function isCamRip(name: string): boolean {
	if (EXPLICIT_CAM.test(name)) return true;
	if (DISC_RIP.test(name) || WEB_RIP.test(name)) return false;
	return SHORT_CAM.test(name);
}

function parseSizeMb(size: string): number {
	const m = size.match(/([\d.]+)\s*(tb|gb|mb|kb)/i);
	if (!m) return 0;
	const n = Number(m[1]);
	if (!Number.isFinite(n)) return 0;
	const unit = m[2].toLowerCase();
	return unit === 'tb' ? n * 1024 * 1024 : unit === 'gb' ? n * 1024 : unit === 'kb' ? n / 1024 : n;
}

/**
 * Rank Showbox copies so real digital/disc releases always beat CAM/TS rips (even a "1080p HDTS"),
 * then higher resolution, then better source tag (BluRay/REMUX > WEB-DL/WEBRip), then larger size.
 */
function compareShowboxFiles(a: FileOption, b: FileOption): number {
	const camA = isCamRip(a.name) ? 1 : 0;
	const camB = isCamRip(b.name) ? 1 : 0;
	if (camA !== camB) return camA - camB;
	const resDiff = (parseInt(b.quality) || 0) - (parseInt(a.quality) || 0);
	if (resDiff !== 0) return resDiff;
	const tier = (name: string) => (DISC_RIP.test(name) ? 2 : WEB_RIP.test(name) ? 1 : 0);
	const tierDiff = tier(b.name) - tier(a.name);
	if (tierDiff !== 0) return tierDiff;
	return parseSizeMb(b.size) - parseSizeMb(a.size);
}
const VIDEO_EXTS = /\.(mp4|mkv|avi|m4v|webm)$/i;

export async function listEpisodes(
	shareUrl: string
): Promise<{ seasons: number[]; episodes: EpisodeInfo[]; qualities: string[] }> {
	const folders = await listFebboxFiles(shareUrl);
	// "Season 1", or just "S01".
	const seasonFolders = folders
		.filter((f) => f.isDir && /season\s*\d+|^s\d{1,2}$/i.test(f.name.trim()))
		.sort((a, b) => {
			const aNum = Number(a.name.match(/\d+/)?.[0] ?? 0);
			const bNum = Number(b.name.match(/\d+/)?.[0] ?? 0);
			return aNum - bNum;
		});

	// A brand-new show sometimes has its episodes loose at the top, with no season folder yet.
	const looseEpisodes = folders.filter((f) => !f.isDir && VIDEO_EXTS.test(f.name) && EP_PATTERN.test(f.name));

	if (!seasonFolders.length && !looseEpisodes.length) return { seasons: [], episodes: [], qualities: [] };

	const episodes: EpisodeInfo[] = [];
	const seasons: number[] = [];
	const allQualities = new Set<string>();

	const seasonListings = await Promise.allSettled(
		seasonFolders.map(async (folder) => {
			const seasonNum = Number(folder.name.match(/\d+/)?.[0] ?? 0);
			const files = await listFebboxFiles(shareUrl, folder.fid);
			return { seasonNum, files };
		})
	);
	const seasonResults = seasonListings.flatMap((listing) => listing.status === 'fulfilled' ? [listing.value] : []);
	const seasonFailed = seasonListings.find((listing) => listing.status === 'rejected');
	// A missing/refused season must not be returned (and cached) as a complete show with that season gone.
	if (seasonFailed) throw (seasonFailed as PromiseRejectedResult).reason;
	if (!seasonFolders.length) {
		// Each loose file says its own season (S01E03); group them like folders would be.
		const bySeason = new Map<number, FebboxFile[]>();
		for (const file of looseEpisodes) {
			const season = Number(file.name.match(EP_PATTERN)![1]);
			bySeason.set(season, [...(bySeason.get(season) ?? []), file]);
		}
		for (const [seasonNum, files] of [...bySeason].sort((a, b) => a[0] - b[0])) seasonResults.push({ seasonNum, files });
	}

	for (const { seasonNum, files } of seasonResults) {
		seasons.push(seasonNum);
		const epFiles = new Map<string, FileOption[]>();

		for (const file of files) {
			if (file.isDir || !VIDEO_EXTS.test(file.name)) continue;
			// "S01E05", or in a season folder just the episode: "… - 05 …", "E05", "Episode 5".
			const ep = Number(file.name.match(EP_PATTERN)?.[2] ?? file.name.match(EP_ONLY)?.[1]);
			if (!ep) continue;

			const quality = file.name.match(QUALITY_PATTERN)?.[1] ?? '';
			if (quality) allQualities.add(quality);
			const key = `${seasonNum}-${ep}`;

			const list = epFiles.get(key) ?? [];
			list.push({ fid: file.fid, quality, name: file.name, size: file.size, ...(isHevcName(file.name) ? { hevc: true } : {}) });
			epFiles.set(key, list);
		}

		for (const [key, fileList] of epFiles) {
			const [s, e] = key.split('-').map(Number);
			fileList.sort(compareShowboxFiles);
			episodes.push({ season: s, episode: e, files: fileList });
		}
	}

	episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
	const qualities = [...allQualities].sort((a, b) => parseInt(b) - parseInt(a));
	return { seasons, episodes, qualities };
}

/* -------------------------------------------------------- stream resolution */

export async function listMovieFiles(shareUrl: string): Promise<FileOption[]> {
	const root = await listFebboxFiles(shareUrl);
	const videos = root.filter((f) => !f.isDir && VIDEO_EXTS.test(f.name));
	// An alternate cut can be in its own folder alongside the main feature.
	const folders = root.filter(f => f.isDir && (!videos.length || movieCut(f.name)));
	const listings = await Promise.allSettled(folders.map(dir => listFebboxFiles(shareUrl, dir.fid)));
	for (const [index, listing] of listings.entries()) {
		if (listing.status === 'rejected') continue;
		const folder = folders[index].name;
		for (const file of listing.value) {
			if (file.isDir || !VIDEO_EXTS.test(file.name)) continue;
			const name = movieCut(folder) && !movieCut(file.name) ? `${folder}/${file.name}` : file.name;
			videos.push({ ...file, name });
		}
	}
	const failed = listings.find(listing => listing.status === 'rejected');
	if (!videos.length && failed) throw failed.reason;

	return videos
		.map((f) => ({
			fid: f.fid,
			quality: f.name.match(QUALITY_PATTERN)?.[1] ?? '',
			name: f.name,
			size: f.size,
			...(isHevcName(f.name) ? { hevc: true } : {})
		}))
		.sort((a, b) => Number(isImaxCopy(b)) - Number(isImaxCopy(a)) || compareShowboxFiles(a, b));
}

/**
 * The video address in Febbox's player page. Its own list comes first: `var sources = [...]`
 * (AUTO — the playlist with every quality — then 1080p, 720p…, and "ORG", the original file,
 * often HEVC). Since 2026-10-20 that list writes its addresses with escaped slashes
 * (`https:\/\/…`), which the plain search below never matched — and the page also carries an
 * old sample list in a comment (`// var ds = [...]`, a 360p 2019 episode of another show whose
 * link expired in 2020), which it did match: every Showbox video "loaded" forever.
 */
function fromSourcesList(html: string): string | null {
	const found = html.match(/var\s+sources\s*=\s*(\[[\s\S]*?\])\s*;/);
	if (!found) return null;
	let list: { file?: string; label?: string; h265?: string | number }[];
	try {
		list = JSON.parse(found[1]);
	} catch {
		return null;
	}
	const playlists = list.filter((s) => s.file && /\.m3u8/i.test(s.file));
	const auto = playlists.find((s) => /auto/i.test(s.label ?? ''));
	if (auto?.file) return auto.file;
	const height = (s: { label?: string }) => Number(s.label?.match(/(\d{3,4})p/i)?.[1] ?? 0);
	const best = [...playlists].sort((a, b) => height(b) - height(a))[0];
	if (best?.file) return best.file;
	// No playlist: a plain file, not the HEVC original if there's another.
	const files = list.filter((s) => s.file);
	return (files.find((s) => !Number(s.h265)) ?? files[0])?.file ?? null;
}

function extractVideoUrl(page: string): string | null {
	const listed = fromSourcesList(page);
	if (listed) return listed;
	// Otherwise any address in the page — not in commented-out code, escaped slashes undone.
	const html = page.replace(/^\s*\/\/.*$/gm, '').replace(/\\\//g, '/');
	const allM3u8: string[] = [];
	const seen = new Set<string>();
	for (const m of html.matchAll(/(https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*)/gi)) {
		if (!seen.has(m[1])) { seen.add(m[1]); allM3u8.push(m[1]); }
	}
	if (allM3u8.length > 1) {
		const master = allM3u8.find((u) => !/\/(360|480|720|1080|2160)p?\//i.test(u));
		if (master) return master;
		// Only one playlist per quality: the best, never just the first listed (often 360p).
		const quality = (u: string) => Number(u.match(/\/(360|480|720|1080|2160)p?\//i)?.[1] ?? 0);
		return [...allM3u8].sort((a, b) => quality(b) - quality(a))[0];
	}
	if (allM3u8.length > 0) return allM3u8[0];

	const mp4 = html.match(/(https?:\/\/[^\s"'<>\\]+\.mp4[^\s"'<>\\]*)/i);
	if (mp4) return mp4[1];

	return null;
}

async function probeAndUpgrade(url: string, debug: string[]): Promise<string> {
	if (!url.includes('.m3u8')) return url;
	try {
		const resp = await fetch(url, {
			headers: {
				'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
				Referer: 'https://www.febcloud.com/',
				Origin: 'https://www.febcloud.com'
			},
			signal: AbortSignal.timeout(8000)
		});
		if (!resp.ok) { debug.push(`probe ${resp.status}`); return url; }
		const text = await resp.text();
		if (text.includes('#EXT-X-STREAM-INF')) {
			const infos = text.match(/#EXT-X-STREAM-INF:[^\n]*/g) || [];
			const summary = infos.map((line) => {
				const res = line.match(/RESOLUTION=(\d+x\d+)/)?.[1] ?? '?';
				const codec = line.match(/CODECS="([^"]+)"/)?.[1] ?? '?';
				return `${res}/${codec}`;
			}).join(', ');
			debug.push(`master (${infos.length} lvl: ${summary})`);
			// (The player asks for this very list next: up to 2.6 s each time on a busy evening.)
			keepShowboxPlaylist(url, text, resp.url || url);
			return url;
		}
		debug.push('media playlist, looking for master');
		const base = url.replace(/[?#].*$/, '');
		const parent = base.replace(/\/[^/]+$/, '');
		const grandparent = parent.replace(/\/[^/]+$/, '');
		const query = url.includes('?') ? url.slice(url.indexOf('?')) : '';
		const candidates = [...new Set([
			grandparent + '/index.m3u8' + query,
			grandparent + '/playlist.m3u8' + query,
			grandparent + '/master.m3u8' + query,
			parent + '/playlist.m3u8' + query,
			parent + '/master.m3u8' + query,
			parent + '/index.m3u8' + query
		])];
		const stop = new AbortController();
		const headers = {
			'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
			Referer: 'https://www.febcloud.com/', Origin: 'https://www.febcloud.com'
		};
		const results = candidates.map(async (c) => {
			const r = await fetch(c, { headers, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(5000)]) });
			if (!r.ok) throw new Error();
			const t = await r.text();
			if (!t.includes('#EXT-X-STREAM-INF')) throw new Error();
			return c;
		}).map((result) => result.catch(() => null));
		for (const result of results) {
			const found = await result;
			if (!found) continue;
			stop.abort();
			debug.push(`found master at ${found.replace(/[?].*/, '?...')}`);
			return found;
		}
		debug.push('no master found');
	} catch (e: unknown) {
		debug.push(`probe err: ${(e as Error)?.message ?? e}`);
	}
	return url;
}

export async function getStreamUrl(
	shareKey: string,
	fid: number,
	token: string
): Promise<{ url: string | null; debug?: string }> {
	const cached = streamCache.get(fid);
	if (cached && linkStillGood(cached)) {
		return { url: cached.url, debug: cached.debug + ' | cached' };
	}

	const existing = streamInFlight.get(fid);
	if (existing) return existing;

	const promise = doGetStreamUrl(shareKey, fid, token);
	streamInFlight.set(fid, promise);
	try {
		return await promise;
	} finally {
		streamInFlight.delete(fid);
	}
}

/** A link Febbox held to 360p (its "quality=" is left on when there's nothing better): that account's allowance is used up. */
export function heldTo360p(url: string): boolean {
	return /[?&]quality=/.test(url);
}

/**
 * With more than one Febbox account (febboxAccounts.ts), the link is asked for with the one with
 * the most fast video left; one that comes back held to 360p sends it to the next.
 */
async function doGetStreamUrl(
	shareKey: string,
	fid: number,
	token: string
): Promise<{ url: string | null; debug?: string }> {
	if (deadFile(shareKey, fid)) return { url: null, debug: 'Showbox file unavailable: "No fid"' };
	const accounts = await accountsToUse().catch(() => [] as FebboxAccount[]);
	if (accounts.length < 2) return linkWith(shareKey, fid, accounts[0] ?? { key: '', token, partition: null, main: true });
	let last: { url: string | null; debug?: string } = { url: null };
	for (const [at, account] of accounts.entries()) {
		const found = await linkWith(shareKey, fid, account);
		found.debug = `account ${at + 1}${account.main ? ' (main)' : ''} | ${found.debug ?? ''}`;
		if (found.url && heldTo360p(found.url) && at < accounts.length - 1) {
			noteHeldBack(account);
			streamCache.delete(fid);
			last = found;
			continue;
		}
		if (found.url) return found;
		last = found;
	}
	return last;
}

async function linkWith(
	shareKey: string,
	fid: number,
	account: FebboxAccount
): Promise<{ url: string | null; debug?: string }> {
	const debug: string[] = [];
	const token = account.token;

	// Electron's net.fetch sends real browser cookies — tried first. Its hidden window can hang
	// until its 20 s timeout (Penguins of Madagascar took 23.6 s to start, 2026-10-26) while Febbox
	// asked directly answers in a second or two: so after a short head start, both, first wins.
	const viaApp = tryElectronStream(shareKey, fid, debug, account).then(async (url) =>
		url ? { url: await probeAndUpgrade(url, debug), debug: debug.join(' | ') } : null
	);
	let appFound = false;
	// Febbox answered that this file is gone ("No fid") or not ours to play: don't wait out the
	// hidden window's 20 s for the same answer.
	let dead = false;
	const headStart = new Promise<void>((r) => setTimeout(r, APP_HEAD_START_MS));
	const direct = Promise.race([viaApp.then((found) => void (appFound = Boolean(found))), headStart]).then(() =>
		appFound ? null : viaServer()
	);
	const found = await new Promise<{ url: string; debug?: string } | null>((resolve) => {
		let settled = false;
		let appDone = false;
		let directDone = false;
		// A null from the app's browser (e.g. its session isn't signed in to Febbox) must not end the
		// race: the server-side lookup with the saved sign-in can still answer.
		const done = (value: { url: string; debug?: string } | null) => {
			if (settled || !value) return;
			settled = true;
			resolve(value);
		};
		const finish = () => {
			if (!settled && appDone && directDone) {
				settled = true;
				resolve(null);
			}
		};
		viaApp.then((answer) => { if (answer) done(answer); appDone = true; finish(); }, () => { appDone = true; finish(); });
		direct.then((answer) => {
			if (answer) done(answer);
			else if (dead) { settled = true; resolve(null); }
			directDone = true;
			finish();
		}, () => {
			if (dead) { settled = true; resolve(null); }
			directDone = true;
			finish();
		});
	});
	if (!found && dead) rememberDeadFile(shareKey, fid);
	if (found) {
		if (streamCache.size >= 300) streamCache.delete(streamCache.keys().next().value!);
		streamCache.set(fid, { url: found.url, debug: found.debug ?? '', ts: Date.now() });
	}
	return found ?? { url: null, debug: debug.join(' | ') };

	/** Febbox asked straight from here, with the saved sign-in (also the way for phone access). */
	async function viaServer(): Promise<{ url: string; debug: string } | null> {
		const headers = {
			Cookie: token,
			'User-Agent':
				'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
			Referer: 'https://www.febcloud.com/',
			Origin: 'https://www.febcloud.com'
		};

		try {
			const resp = await fetch('https://www.febcloud.com/file/player', {
				method: 'POST',
				headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
				body: `fid=${fid}&share_key=${shareKey}`,
				signal: AbortSignal.timeout(15000)
			});
			debug.push(`player ${resp.status}`);
			if (resp.ok) {
				const html = await resp.text();
				const url = extractVideoUrl(html);
				if (url) {
					const upgraded = await probeAndUpgrade(url, debug);
					return { url: upgraded, debug: debug.join(' | ') };
				}
				const preview = html.length < 300 ? html : `${html.length}ch`;
				debug.push(`player: ${preview}`);
				// The file was removed from the share (or the share is gone): no other endpoint can
				// play it, so stop here instead of asking the download endpoint too.
				if (/"msg"\s*:\s*"(?:No fid|File not found|Share not found|file does not exist)/i.test(html)) {
					dead = true;
					return null;
				}
			}
		} catch (e: unknown) {
			debug.push(`player err: ${(e as Error)?.message ?? e}`);
		}

		try {
			const resp = await fetch(
				`https://www.febcloud.com/file/share_download?share_key=${shareKey}&fid=${fid}`,
				{ headers, signal: AbortSignal.timeout(15000) }
			);
			debug.push(`dl ${resp.status}`);
			if (resp.ok) {
				const text = await resp.text();
				const url = tryParseDownloadUrl(text);
				if (url) return { url, debug: debug.join(' | ') };
				debug.push(`dl: ${text.slice(0, 200)}`);
				if (/"msg"\s*:\s*"(?:No fid|File not found|Share not found)/i.test(text)) dead = true;
			}
		} catch (e: unknown) {
			debug.push(`dl err: ${(e as Error)?.message ?? e}`);
		}
		return null;
	}
}

/** How long the app's hidden window has to itself before Febbox is also asked directly. */
const APP_HEAD_START_MS = 3000;

async function tryElectronStream(
	shareKey: string,
	fid: number,
	debug: string[],
	account: FebboxAccount
): Promise<string | null> {
	// Hidden BrowserWindow: load the player page, wait for JW Player,
	// and read its source URL (the real HD m3u8). Another account than the main one: in its
	// own cookie store.
	const bw = await electronGetVideoUrl(shareKey, fid, account.partition ? { partition: account.partition, token: account.token } : undefined);
	if (bw.error) {
		debug.push(`bw: ${bw.error}`);
	} else {
		if (bw.videoInfo) debug.push(`vi: ${bw.videoInfo.slice(0, 300)}`);
		if (bw.capturedUrl) {
			debug.push('hd:' + bw.capturedUrl.substring(0, 150));
			return bw.capturedUrl;
		}
		if (bw.playerHtml) {
			const url = extractVideoUrl(bw.playerHtml);
			if (url) return url;
			const preview = bw.playerHtml.length < 300 ? bw.playerHtml : `${bw.playerHtml.length}ch`;
			debug.push(`bw-player: ${preview}`);
		}
	}

	// Fallback: net.fetch player page with credentials (the main account's: not for another).
	if (!account.main) return null;
	const r1 = await electronFetch('https://www.febcloud.com/file/player', {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: `fid=${fid}&share_key=${shareKey}`
	});
	if (r1.error) {
		debug.push(`net: ${r1.error}`);
		return null;
	}
	debug.push(`e-player ${r1.status}`);
	if (r1.status === 200) {
		const url = extractVideoUrl(r1.body);
		if (url) return url;
		const preview = r1.body.length < 300 ? r1.body : `${r1.body.length}ch`;
		debug.push(`e-player: ${preview}`);
	}

	return null;
}

function tryParseDownloadUrl(text: string): string | null {
	try {
		const data = JSON.parse(text);
		if (data?.data?.download_url) return data.data.download_url;
		if (data?.data?.url) return data.data.url;
		if (data?.data?.link) return data.data.link;
		if (typeof data?.data === 'string' && data.data.startsWith('http')) return data.data;
	} catch {
		return extractVideoUrl(text);
	}
	return null;
}

export function prefetchStreamUrls(shareKey: string, fids: number[], token: string) {
	let chain = Promise.resolve<unknown>(undefined);
	for (const fid of fids) {
		const cached = streamCache.get(fid);
		if (cached && linkStillGood(cached)) continue;
		chain = chain.then(() => getStreamUrl(shareKey, fid, token).catch(() => {}));
	}
}

function titleWords(s: string): string[] {
	return s.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter((w) => w.length > 1 || /^\d$/.test(w));
}

function trailingNumber(s: string): string | null {
	const m = s.trim().match(/\b(\d+)$/);
	return m ? m[1] : null;
}

function wordOverlap(a: string[], b: string[]): number {
	const setB = new Set(b);
	return a.filter((w) => setB.has(w)).length;
}

function extractYear(info: string): string | null {
	const m = info.match(/\b(19|20)\d{2}\b/);
	return m ? m[0] : null;
}

/** Companion/making-of/behind-the-scenes titles must never match a feature film or show unless explicitly requested. */
const COMPANION_RE = /\b(making\s+of|making\s+|behind\s+the\s+scenes|the\s+story\s+of|inside\s+the\s+making|a\s+look\s+inside|special\s+look|featurette|bonus\s+features?|blooper|gag\s+reel|deleted\s+scenes?|commentary|recap)\b/i;

/** True when a candidate (or previously cached) Showbox title is a making-of/companion title for a normal film/show query. */
export function isBadCompanionMatch(candidateTitle: string, query: string): boolean {
	if (!candidateTitle || !query) return false;
	return !COMPANION_RE.test(query) && COMPANION_RE.test(candidateTitle);
}

export function bestMatch(
	items: ShowboxResult[],
	query: string,
	wantType: string,
	wantYear: string,
	strictYear = false
): ShowboxResult | null {
	if (strictYear && wantYear) items = items.filter(r => extractYear(r.info) === wantYear);
	if (!items.length) return null;
	query = withoutQualifier(query);
	const want = query.toLowerCase().trim();
	const wantWords = titleWords(query);
	const wantNum = trailingNumber(want);
	const wantCompanion = COMPANION_RE.test(want);

	let exactWithYear: ShowboxResult | null = null;
	let exactNoYear: ShowboxResult | null = null;
	for (const r of items) {
		const t = r.title.toLowerCase();
		if (t !== want) continue;
		if (wantType && r.type !== wantType) continue;
		if (wantYear && r.info.includes(wantYear)) { exactWithYear = r; break; }
		if (!exactNoYear) exactNoYear = r;
	}
	if (exactWithYear) return exactWithYear;
	if (exactNoYear && !wantYear) return exactNoYear;
	if (exactNoYear && wantYear) {
		const ey = extractYear(exactNoYear.info);
		// Showbox gives series no year ("SS 24 EPS 9"). The exact name of a series is trusted from
		// any year (Law & Order: Special Victims Unit is 1999); a film's only from 2000 on, since
		// old and new films share names ("Face to Face", 1946 and 2019).
		if (!ey && (exactNoYear.type === 'tv' || Number(wantYear) >= 2000)) return exactNoYear;
		if (ey && Math.abs(Number(ey) - Number(wantYear)) <= 5) return exactNoYear;
	}

	let best: ShowboxResult | null = null;
	let bestScore = 0;
	for (const r of items) {
		if (wantType && r.type !== wantType) continue;
		const t = r.title.toLowerCase();
		// Reject making-of / behind-the-scenes / featurette titles unless the query asked for one
		// (e.g. "Turning Red" must never match "Embrace the Panda: Making Turning Red").
		if (!wantCompanion && COMPANION_RE.test(t)) continue;
		if (r.type === 'tv' && expandedSeriesName(query, r.title)) continue;
		const rWords = titleWords(r.title);

		if (wantNum) {
			const resultNum = trailingNumber(t);
			if (resultNum !== wantNum) continue;
		}

		const overlap = wordOverlap(wantWords, rWords);
		const coverage = wantWords.length > 0 ? overlap / wantWords.length : 0;
		const reverseCoverage = rWords.length > 0 ? overlap / rWords.length : 0;
		// Don't let a short title match a much longer unrelated title just because the year matches
		// (allow direct subtitles like "Title: Subtitle", otherwise require >= 50% of result words to match).
		const isDirectSubtitle = t.startsWith(`${want}:`) || t.startsWith(`${want} -`);
		if (rWords.length > wantWords.length && reverseCoverage < 0.5 && !isDirectSubtitle) continue;
		let score = Math.min(coverage, reverseCoverage + (reverseCoverage >= 0.6 ? 0.2 : 0.05));
		if (t === want) {
			score = Math.max(score, 0.95);
		} else if (want.includes(t) && t.length / want.length > 0.6) {
			score = Math.max(score, 0.9);
		} else if (t.includes(want) && want.length / t.length > 0.6) {
			score = Math.max(score, 0.85);
		}
		if (wantYear) {
			const resultYear = extractYear(r.info);
			if (r.info.includes(wantYear)) {
				score += 0.15;
			} else if (resultYear && resultYear !== wantYear) {
				if (t === want && Math.abs(Number(resultYear) - Number(wantYear)) <= 5) {
					// close enough year for exact title match
				} else {
					continue;
				}
			} else if (!resultYear) {
				if (t === want && (r.type === 'tv' || Number(wantYear) >= 2000)) {
					// no year info + exact title + modern request = trust it
				} else {
					score -= 0.4;
				}
			}
		}
		if (score > bestScore) {
			bestScore = score;
			best = r;
		}
	}

	if (best && bestScore >= 0.65) return best;
	return null;
}
