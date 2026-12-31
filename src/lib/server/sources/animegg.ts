/**
 * Animegg (www.animegg.org): anime series, films, OVAs and specials.
 *
 * - Listing: search (`/search/?q=`) and series pages (`/series/<slug>`) name its entries and
 *   whether each episode has a subbed / dubbed player. Later seasons ("... Season 2") follow the
 *   main entry; OVAs / specials / films are separate entries and go to the Specials list.
 * - Playing: an episode page has one embed per sound (subbed / dubbed); the embed holds
 *   `videoSources`, direct MP4 files on the same site with a one-off `for` token. The files only
 *   answer requests that come from Animegg's own page, so Catalog asks through its relay with
 *   Animegg's Referer/Origin and plays the MP4 in its own video element.
 */
import type { TmdbShow } from '../combinedEpisodes';
import type { FileOption } from '../showbox';
import type { AnimeCopies } from './index';
import { normalizeTitle } from '../metadata/types';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { noAnswerSince, noteNoAnswer, waitForListing } from '../noAnswer';
import { pageText } from '../pageText';
import { ANIMEGG_ORIGIN, parseAnimeggShareKey, parseAnimeggSeriesKey } from '../../animegg';
import { isAnimeFilm } from '../animeFilm';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/** What Animegg's video files are asked with (without these they answer "Invalid request"). */
export const ANIMEGG_HEADERS: Record<string, string> = {
	'User-Agent': UA,
	Referer: `${ANIMEGG_ORIGIN}/`,
	Origin: ANIMEGG_ORIGIN
};

const KEEP_MS = 15 * 60_000;
const CACHE_MS = 6 * 60 * 60_000;
const kept = new Map<string, { at: number; url: string }>();
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
// Animegg's pages answer slowly (Cloudflare, often 8-25 s each), so these wait longer than the sites in general.
const SEARCH_TIMEOUT = 25_000;
const SERIES_TIMEOUT = 30_000;
const EPISODE_TIMEOUT = 30_000;
const EMBED_TIMEOUT = 60_000;
const SEARCH_WAIT = 28_000;
const searchInFlight = new Map<string, Promise<SearchEntry[] | null>>();
const seriesInFlight = new Map<string, Promise<SeriesEpisode[] | null>>();

function cached<T>(key: string): T | undefined {
	const hit = getOrderCache(key);
	return hit && Date.now() - hit.at < CACHE_MS ? (hit.value as T) : undefined;
}

function remember(key: string, value: unknown): void {
	saveOrderCache(key, value, Date.now());
}

type SearchEntry = { slug: string; title: string; alt: string[]; count: number };
type SeriesEpisode = { number: number; sub: boolean; dub: boolean };

/** Search results (name, other names, episode count). Null when the site didn't answer. */
async function searchAnimegg(query: string): Promise<SearchEntry[] | null> {
	const key = `animegg-search|${query.toLowerCase()}`;
	const hit = cached<SearchEntry[]>(key);
	if (hit) return hit;
	const running = searchInFlight.get(key);
	if (running) return running;
	const work = (async () => {
		try {
			const response = await fetch(`${ANIMEGG_ORIGIN}/search/?q=${encodeURIComponent(query)}`, {
				headers: ANIMEGG_HEADERS,
				signal: AbortSignal.timeout(SEARCH_TIMEOUT)
			});
			if (!response.ok) return null;
			const html = await response.text();
			const entries: SearchEntry[] = [];
			const seen = new Set<string>();
			for (const match of html.matchAll(/<a href="\/series\/([a-z0-9-]+)"[^>]*class="mse"[^>]*>([\s\S]*?)<\/a>/gi)) {
				const slug = match[1];
				const block = match[2];
				const title = pageText(/<h2>([\s\S]*?)<\/h2>/i.exec(block)?.[1] ?? '');
				if (!title || seen.has(slug)) continue;
				const count = Number(/Episodes:\s*([\d,]+)/i.exec(block)?.[1]?.replace(/,/g, '') ?? 0) || 0;
				const altRaw = /Alt Titles\s*:\s*([\s\S]*?)<\/div>/i.exec(block)?.[1] ?? '';
				const alt = pageText(altRaw).split(/\s*[;,]\s*/).map((s) => s.trim()).filter(Boolean);
				entries.push({ slug, title, alt, count });
				seen.add(slug);
			}
			if (entries.length) remember(key, entries);
			return entries;
		} catch {
			return null;
		}
	})();
	searchInFlight.set(key, work);
	void work.then(() => { if (searchInFlight.get(key) === work) searchInFlight.delete(key); });
	return work;
}

/** The episodes of one series page, with whether each lists subbed / dubbed. Null when it failed. */
async function seriesEpisodes(slug: string): Promise<SeriesEpisode[] | null> {
	const key = `animegg-series|${slug}`;
	const hit = cached<SeriesEpisode[]>(key);
	if (hit) return hit;
	const running = seriesInFlight.get(key);
	if (running) return running;
	const work = (async () => {
		try {
			const response = await fetch(`${ANIMEGG_ORIGIN}/series/${slug}`, {
				headers: ANIMEGG_HEADERS,
				signal: AbortSignal.timeout(SERIES_TIMEOUT)
			});
			if (!response.ok) return null;
			const html = await response.text();
			const list = /<ul[^>]*class="[^"]*newmanga[^"]*"[^>]*>([\s\S]*?)<\/ul>/i.exec(html)?.[1];
			if (!list) return null;
			const found = new Map<number, { sub: boolean; dub: boolean }>();
			for (const item of list.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
				const li = item[1];
				const link = /href="([^"]*?-episode-(\d+))([^"]*)"/i.exec(li);
				if (!link) continue;
				const number = Number(link[2]);
				if (!Number.isInteger(number) || number < 1) continue;
				const prev = found.get(number) ?? { sub: false, dub: false };
				prev.sub ||= /#subbed|btn-subbed|\bSUBBED\b/i.test(li);
				prev.dub ||= /#dubbed|btn-dubbed|\bDUBBED\b/i.test(li);
				found.set(number, prev);
			}
			const episodes = [...found].map(([number, versions]) => ({
				number,
				// (A page whose episode rows don't carry version badges is still a subbed listing.)
				sub: versions.sub || (!versions.sub && !versions.dub),
				dub: versions.dub
			})).sort((a, b) => a.number - b.number);
			if (!episodes.length) return null;
			remember(key, episodes);
			return episodes;
		} catch {
			return null;
		}
	})();
	seriesInFlight.set(key, work);
	void work.then(() => { if (seriesInFlight.get(key) === work) seriesInFlight.delete(key); });
	return work;
}

const keyOf = (name: string) => normalizeTitle(name.replace(/[’‘]/g, "'").replace(/['’]/g, ''));

function shortQuery(name: string): string {
	const clean = name.replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N} ':-]+/gu, ' ').replace(/\s+/g, ' ').trim();
	const before = clean.split(/\s*[:：]\s*|\s+-\s+/)[0].trim();
	if (before.length >= 4) return before;
	return clean.split(' ').slice(0, 2).join(' ').trim();
}

/**
 * Searches several names in parallel and uses the first answers: a slow query keeps
 * warming its own cache in the background instead of holding the title page's check.
 */
async function searchForNames(names: string[]): Promise<{ entries: SearchEntry[]; answered: boolean }> {
	const queries = [...new Set([...names, ...names.map(shortQuery)].map((q) => q.trim()).filter((q) => q.length >= 2))].slice(0, 5);
	const searches = queries.map((query) => searchAnimegg(query));
	const captured: (SearchEntry[] | null)[] = searches.map(() => null);
	searches.forEach((work, index) => {
		void work.then((value) => { captured[index] = value; }).catch(() => {});
	});
	const firstEntries = Promise.any(searches.map((work) => work.then((value) => {
		if (value && value.length) return value;
		throw new Error('empty');
	}))).catch(() => null);
	const allSettled = Promise.allSettled(searches).then(() => null);
	await Promise.race([firstEntries, allSettled, sleep(SEARCH_WAIT).then(() => null)]);
	// (Give a sibling query that answered at the same moment its entries too.)
	await sleep(120);
	const answered = captured.some((value) => value !== null);
	return { entries: dedupeEntries(captured.filter((value): value is SearchEntry[] => Boolean(value)).flat()), answered };
}

function dedupeEntries(entries: SearchEntry[]): SearchEntry[] {
	return [...new Map(entries.map((entry) => [entry.slug, entry])).values()];
}

/** The subbed / dubbed embed id from an episode page. */
function embedFromEpisodePage(html: string, kind: 'sub' | 'dub'): number | null {
	const wanted = kind === 'dub' ? 'dubbed' : 'subbed';
	const tabs = new Map<string, number>();
	for (const item of html.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
		const block = item[1];
		const id = /data-id=['"](\d+)['"]/.exec(block)?.[1];
		const version = /data-version=["'](subbed|dubbed)["']/i.exec(block)?.[1]?.toLowerCase();
		if (id && version) tabs.set(version, Number(id));
	}
	return tabs.get(wanted) ?? null;
}

/** The embed's videoSources, best picture first. */
function sourcesOf(html: string): { file: string; label: string; rank: number; order: number }[] {
	const block = /var\s+videoSources\s*=\s*\[([\s\S]*?)\];/.exec(html)?.[1] ?? '';
	const out: { file: string; label: string; rank: number; order: number }[] = [];
	let order = 0;
	for (const m of block.matchAll(/\{([^{}]*)\}/g)) {
		const obj = m[1];
		if (/isBk\s*:\s*true/.test(obj)) continue;
		const file = /file:\s*(["'])(.*?)\1/.exec(obj)?.[2]?.replace(/\\\//g, '/').replace(/&amp;/g, '&');
		const label = /label:\s*(["'])(.*?)\1/.exec(obj)?.[2] ?? '';
		if (!file || !/^\/play\//.test(file)) continue;
		out.push({ file, label, rank: parseInt(label, 10) || 0, order: order++ });
	}
	return out.sort((a, b) => b.rank - a.rank || a.order - b.order);
}

/** The direct MP4 for an Animegg copy, or why it has none. `refresh`: its token may be spent. */
export async function animeggStream(shareKey: string, refresh = false): Promise<{ url: string; why?: string }> {
	const fixed = parseAnimeggShareKey(shareKey);
	const series = fixed ? null : parseAnimeggSeriesKey(shareKey);
	if (!fixed && !series) return { url: '', why: 'Not an Animegg copy' };
	const hit = kept.get(shareKey);
	if (hit && !refresh && Date.now() - hit.at < KEEP_MS) return { url: hit.url };
	try {
		let embed = fixed?.embed ?? 0;
		if (!embed && series) {
			const episodePage = await fetch(`${ANIMEGG_ORIGIN}/${series.slug}-episode-${series.episode}`, {
				headers: ANIMEGG_HEADERS,
				signal: AbortSignal.timeout(EPISODE_TIMEOUT)
			});
			if (!episodePage.ok) return { url: '', why: `Animegg answered ${episodePage.status}` };
			embed = embedFromEpisodePage(await episodePage.text(), series.kind) ?? 0;
			if (!embed) return { url: '', why: `Animegg listed no ${series.kind === 'dub' ? 'dubbed' : 'subbed'} player for this episode` };
		}
		const response = await fetch(`${ANIMEGG_ORIGIN}/embed/${embed}`, {
			headers: ANIMEGG_HEADERS,
			signal: AbortSignal.timeout(EMBED_TIMEOUT)
		});
		if (!response.ok) return { url: '', why: `Animegg answered ${response.status}` };
		const source = sourcesOf(await response.text())[0];
		if (!source) return { url: '', why: 'Animegg listed no video for this episode' };
		const url = new URL(source.file, ANIMEGG_ORIGIN);
		if (url.protocol !== 'https:' || url.host !== 'www.animegg.org') return { url: '', why: 'Animegg gave an unexpected video address' };
		kept.set(shareKey, { at: Date.now(), url: url.href });
		return { url: url.href };
	} catch {
		return { url: '', why: 'Animegg did not answer' };
	}
}

type EpisodeKinds = { available: boolean; sub: boolean; dub: boolean } | null;
const kindsInFlight = new Map<string, Promise<EpisodeKinds>>();

/** Which players an episode page has: null when the page didn't answer, `available:false` when it has no player. */
async function episodeKinds(slug: string, episode: number): Promise<EpisodeKinds> {
	const key = `animegg-episode|${slug}|${episode}`;
	const cachedKinds = getOrderCache(key);
	if (cachedKinds && Date.now() - cachedKinds.at < CACHE_MS) return cachedKinds.value as EpisodeKinds;
	const running = kindsInFlight.get(key);
	if (running) return running;
	const work = (async (): Promise<EpisodeKinds> => {
		try {
			const response = await fetch(`${ANIMEGG_ORIGIN}/${slug}-episode-${episode}`, {
				headers: ANIMEGG_HEADERS,
				signal: AbortSignal.timeout(EPISODE_TIMEOUT)
			});
			if (!response.ok) return null;
			const html = await response.text();
			const sub = embedFromEpisodePage(html, 'sub') !== null;
			const dub = embedFromEpisodePage(html, 'dub') !== null;
			const kinds: EpisodeKinds = sub || dub ? { available: true, sub, dub } : { available: false, sub: false, dub: false };
			remember(key, kinds);
			return kinds;
		} catch {
			return null;
		}
	})();
	kindsInFlight.set(key, work);
	void work.then(() => { if (kindsInFlight.get(key) === work) kindsInFlight.delete(key); });
	return work;
}

function filesFor(slug: string, episode: number, sub: boolean, dub: boolean, parts = 1): FileOption[] {
	const files: FileOption[] = [];
	const multi = parts > 1 ? { part: episode } : {};
	if (sub) {
		files.push({
			fid: -62, source: 'Animegg', audio: 'Japanese', quality: 'HD', size: '',
			name: parts > 1 ? `Animegg · Part ${episode} · Japanese audio` : 'Animegg · Japanese audio',
			shareKey: `animegg:series:${slug}:${episode}:sub`, ...multi
		});
	}
	if (dub) {
		files.push({
			fid: -63, source: 'Animegg', audio: 'English', quality: 'HD', size: '',
			name: parts > 1 ? `Animegg · Part ${episode} · English audio` : 'Animegg · English audio',
			shareKey: `animegg:series:${slug}:${episode}:dub`, ...multi
		});
	}
	return files;
}

/**
 * An anime show's episodes on Animegg, in TMDB's season/episode numbering. Its main series entry
 * comes first; later seasons ("... Season 2") follow it and fill the show's next episodes. OVAs,
 * specials and films found as separate entries become Specials rows.
 */
export async function animeggSeriesFiles(show: TmdbShow, title: string, wait = 8000, onPending?: () => void): Promise<Map<string, AnimeCopies>> {
	const out = new Map<string, AnimeCopies>();
	if (!show.anime) return out;
	const since = Date.now();
	const work = (async () => {
		const names = [...new Set([title, show.name, ...(show.original ? [show.original] : [])].filter(Boolean))];
		const { entries, answered } = await searchForNames(names);
		if (!answered) {
			noteNoAnswer('Animegg');
			return;
		}
		if (!entries.length) return;
		const baseKeys = new Set(names.map(keyOf).filter(Boolean));
		const keysOf = (entry: SearchEntry) => [entry.title, ...entry.alt].map(keyOf).filter(Boolean);
		const roots = entries.filter((entry) => keysOf(entry).some((key) => baseKeys.has(key)));
		if (!roots.length) return;
		const root = roots.find((entry) => baseKeys.has(keyOf(entry.title))) ?? roots[0];
		const rootKeys = new Set([keyOf(root.title), ...root.alt.map(keyOf), ...baseKeys]);
		const continuation = /^(?:season\s*\d+|part\s*\d+|\d+(?:st|nd|rd|th)?\s*season|cour\s*\d+|the\s+final\s+season|final\s+season|second\s+season|third\s+season|fourth\s+season|iv|iii|ii|2|3|4|5)\b/;
		const later = entries
			.filter((entry) => entry.slug !== root.slug && keysOf(entry).some((key) => {
				for (const base of rootKeys) {
					if (key.startsWith(base + ' ') && continuation.test(key.slice(base.length + 1))) return true;
				}
				return false;
			}))
			.map((entry) => ({ entry, order: Number(/(?:season\s*|part\s*)(\d+)/i.exec(keysOf(entry).join(' '))?.[1] ?? 99) }))
			.sort((a, b) => a.order - b.order);
		const regular = [root, ...later.map((one) => one.entry)];
		const regularSlugs = new Set(regular.map((entry) => entry.slug));
		const specialMarker = /\b(?:ova|oad|special|specials|movie|film|recap)\b/;
		const specials = entries.filter((entry) => !regularSlugs.has(entry.slug) && keysOf(entry).some((key) =>
			specialMarker.test(key) && [...rootKeys].some((base) => key === base || key.startsWith(base + ' '))
		));
		const [regularPages, specialPages] = await Promise.all([
			Promise.all(regular.map(async (entry) => ({ entry, episodes: await seriesEpisodes(entry.slug) }))),
			Promise.all(specials.map(async (entry) => ({ entry, episodes: await seriesEpisodes(entry.slug) })))
		]);
		const seasons = show.seasons.filter((s) => s.number > 0 && s.count > 0).sort((a, b) => a.number - b.number);
		let offset = 0;
		let failed = false;
		if (seasons.length) {
			for (const { entry, episodes } of regularPages) {
				// Don't shift later seasons into the wrong slots when an earlier season failed.
				if (!episodes) { failed = true; break; }
				const last = Math.max(...episodes.map((ep) => ep.number));
				// A later entry numbered on from the first season (its first episode is 13, not 1) already
				// uses the show's continuous numbers: don't add the earlier seasons' offset to it again.
				const base = Math.min(...episodes.map((ep) => ep.number)) > 1 ? 0 : offset;
				for (const ep of episodes) {
					let left = base + ep.number;
					let slot: { season: number; episode: number } | null = null;
					for (const s of seasons) {
						if (left <= s.count) { slot = { season: s.number, episode: left }; break; }
						left -= s.count;
					}
					if (!slot) continue;
					const files = filesFor(entry.slug, ep.number, ep.sub, ep.dub);
					if (!files.length) continue;
					const key = `${slot.season}-${slot.episode}`;
					const existing = out.get(key);
					if (existing) existing.files.push(...files);
					else out.set(key, { files });
				}
				offset = base + last;
			}
		}
		for (const { entry, episodes } of specialPages) {
			if (!episodes) { failed = true; continue; }
			const release = {
				names: [entry.title, ...entry.alt].filter(Boolean),
				year: null,
				film: /\b(?:movie|film)\b/i.test(entry.title),
				count: episodes.length
			};
			for (const ep of episodes) {
				const files = filesFor(entry.slug, ep.number, ep.sub, ep.dub);
				if (!files.length) continue;
				out.set(`0-${entry.slug}:${ep.number}`, {
					files,
					name: entry.title,
					specialKey: `animegg:${entry.slug}:${ep.number}`,
					part: ep.number,
					release
				});
			}
		}
		if (failed) noteNoAnswer('Animegg');
	})().catch(() => { noteNoAnswer('Animegg'); });
	await waitForListing('Animegg', work, wait);
	if (noAnswerSince('Animegg', since) || noAnswerSince('TMDB', since)) onPending?.();
	return new Map(out);
}

/** An anime film on Animegg (its single-episode entry), matched by its title or another name. */
export async function animeggFilm(title: string, year = ''): Promise<FileOption[]> {
	if ((await isAnimeFilm(title, year).catch(() => null)) === false) return [];
	const names = [...new Set([title, shortQuery(title)].filter((name) => name.length >= 2))];
	const { entries, answered } = await searchForNames(names);
	if (!answered) {
		noteNoAnswer('Animegg');
		return [];
	}
	if (!entries.length) return [];
	const positional = /^(?:the|a|an)\s+/i;
	const titleKeys = new Set([keyOf(title), keyOf(title.replace(positional, '')), keyOf(shortQuery(title))].filter(Boolean));
	const matches = entries.filter((entry) => [entry.title, ...entry.alt].some((name) => {
		const key = keyOf(name);
		return titleKeys.has(key) || titleKeys.has(key.replace(positional, ''));
	}));
	if (!matches.length) return [];
	const entry = matches.find((one) => !/\bdub\b/i.test(one.title)) ?? matches[0];
	const episodes = await seriesEpisodes(entry.slug);
	if (!episodes?.length) return [];
	// A film told in parts (Memories: 3 segments, 3 episodes): each part is its own copy.
	const numbered = episodes.filter((ep) => ep.number > 0).sort((a, b) => a.number - b.number);
	// A film is one file or a few parts; a long series matching the title is not a film.
	if (numbered.length > 6) return [];
	const list = numbered.length > 1 ? numbered : [episodes.find((ep) => ep.number === 1) ?? episodes[0]];
	const files: FileOption[] = [];
	for (const episode of list) {
		const kinds = await episodeKinds(entry.slug, episode.number);
		if (kinds && !kinds.available) continue;
		files.push(...(kinds
			? filesFor(entry.slug, episode.number, kinds.sub, kinds.dub, list.length)
			: filesFor(entry.slug, episode.number, episode.sub, episode.dub, list.length)));
	}
	// (A year on the search entry isn't shown by Animegg; the title match settles the film.)
	void year;
	return files;
}
