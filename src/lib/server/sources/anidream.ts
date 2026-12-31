/**
 * AniDream (anidream.to): plain-HTTP TanStack server functions by AniList id, then FlixCloud HLS.
 * The stream URL is the same FlixCloud family Catalog's relay already serves (no `fk` transform).
 * Sub/dub are audio tracks in one master, not separate URLs; the copies tell WatchPlayer which
 * audio to choose. The child playlist tokens last about two minutes after the master is fetched:
 * normal starts and playback are fine, but a quality/audio switch later may need a reload.
 */
import { toJSON } from 'seroval';
import { trustVideoHost } from '../relayHosts';
import { noteNoAnswer } from '../noAnswer';
import type { FileOption } from '../showbox';

const ORIGIN = 'https://anidream.to';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const SEARCH = '106b82f7a2b5783e3a3aed32e330e18e28a5006cded7804c38ebc41464230772';
const EPISODES = '1d1af96a8e66b1b50ba5238bd9929c6a896cb0f633ffb0a10a0027c8743cd688';
const EPISODE_SUMMARY = 'd5b3d85079bcca3f73054f3a5e99923a0d058c351cc66dfe5ba4d8b103f70d3a';
const PLAYBACK = '5ebed94ee2be52c6280fe2b832298a7f8a78c1dc67d7f28b42231743b2ebde1a';

export type AnidreamEntry = {
	id: number;
	anilist_id?: number;
	mal_id?: number | null;
	title?: { romaji?: string | null; english?: string | null; native?: string | null };
	synonyms?: string[] | null;
	format?: string | null;
	start_date?: { year?: number | null; month?: number | null; day?: number | null } | null;
	episodes_total?: number | null;
	episodes_aired?: number | null;
};
type AnidreamEpisode = { number: number; has_sub?: boolean; has_dub?: boolean; title?: unknown };
type EpisodeSummary = { total?: number };

/** Decode the seroval values in a server-function answer (plain values, dates, arrays, objects). */
function decode(node: any, seen = new Map<number, unknown>()): any {
	if (node === null || typeof node !== 'object') return node;
	if (Array.isArray(node)) return node.map((value) => decode(value, seen));
	switch (node.t) {
		case 0: return Number(node.s);
		case 1: return node.s;
		case 2: return [null, undefined, true, false][Number(node.s)] ?? null;
		case 3: return BigInt(node.s);
		case 4: return seen.get(Number(node.i));
		case 6: return new RegExp(node.c ?? '', node.m ?? '');
		case 5: return new Date(node.s);
		case 9: {
			const array: unknown[] = [];
			if (node.i !== undefined) seen.set(node.i, array);
			for (const value of node.a ?? []) array.push(decode(value, seen));
			return array;
		}
		case 10:
		case 11: {
			const object: Record<string, unknown> = {};
			if (node.i !== undefined) seen.set(node.i, object);
			if (node.p?.k) for (let i = 0; i < node.p.k.length; i++) object[node.p.k[i]] = decode(node.p.v[i], seen);
			return object;
		}
		default: return node;
	}
}

const CALL_GAP_MS = 400;
let callTail: Promise<void> = Promise.resolve();
let lastCallAt = 0;
let coolUntil = 0;

/** One request at a time, spaced apart, waiting out an upstream "try again in N seconds" cooldown. */
function takeCallTurn(): Promise<void> {
	const mine = callTail.then(async () => {
		for (;;) {
			const left = Math.max(lastCallAt + CALL_GAP_MS, coolUntil) - Date.now();
			if (left <= 0) break;
			await new Promise((resolve) => setTimeout(resolve, Math.min(left, 1000)));
		}
		lastCallAt = Date.now();
	});
	callTail = mine.catch(() => {});
	return mine;
}

function noteRateLimit(text: string): void {
	const match = /try again in (\d+)\s*(second|minute)/i.exec(text);
	const wait = match ? Number(match[1]) * (match[2].toLowerCase().startsWith('min') ? 60_000 : 1000) : 30_000;
	coolUntil = Math.max(coolUntil, Date.now() + wait);
}

async function call<T>(hash: string, data: unknown, timeout = 8000): Promise<T> {
	await takeCallTurn();
	const payload = encodeURIComponent(JSON.stringify(toJSON({ data })));
	const response = await fetch(`${ORIGIN}/_serverFn/${hash}?payload=${payload}`, {
		headers: {
			'User-Agent': UA,
			'x-tsr-serverFn': 'true',
			accept: 'application/x-tss-framed, application/x-ndjson, application/json',
			origin: ORIGIN,
			referer: `${ORIGIN}/`
		},
		signal: AbortSignal.timeout(timeout)
	});
	const text = await response.text();
	if (!response.ok) {
		const limited = response.status === 429 || /too many requests/i.test(text);
		if (limited) noteRateLimit(text);
		throw new Error(limited ? 'AniDream is rate-limiting lookups; trying again shortly' : `AniDream answered HTTP ${response.status}`);
	}
	let wrapper: { result?: unknown; error?: unknown };
	try {
		wrapper = decode(JSON.parse(text)) as { result?: unknown; error?: unknown };
	} catch {
		throw new Error(`AniDream answered HTTP ${response.status}`);
	}
	if (wrapper.error) {
		const message = typeof wrapper.error === 'string' ? wrapper.error : JSON.stringify(wrapper.error);
		if (/too many requests|rate limit/i.test(message)) {
			noteRateLimit(message);
			throw new Error('AniDream is rate-limiting lookups; trying again shortly');
		}
		throw new Error(message);
	}
	return wrapper.result as T;
}

const searchCache = new Map<string, { at: number; items: AnidreamEntry[] }>();
const episodeCache = new Map<number, { at: number; episodes: AnidreamEpisode[] }>();
const MINUTE = 60_000;

export async function searchAnidream(query: string): Promise<AnidreamEntry[]> {
	const key = query.toLowerCase();
	const kept = searchCache.get(key);
	if (kept && Date.now() - kept.at < 30 * MINUTE) return kept.items;
	try {
		const answer = await call<{ items?: AnidreamEntry[] }>(SEARCH, { type: 'ANIME', q: query, page: 1, limit: 30, isAdult: false });
		if (!Array.isArray(answer?.items)) {
			noteNoAnswer('AniDream');
			return [];
		}
		const items = answer.items.filter((entry) => Number.isSafeInteger(entry?.id) && entry.id > 0);
		searchCache.set(key, { at: Date.now(), items });
		return items;
	} catch {
		// One failed query must not reject the whole placement search batch.
		noteNoAnswer('AniDream');
		return [];
	}
}

/** AniDream's episode range endpoint rejects a span wider than 100 numbers ("A range is at most 100 numbers"). */
const RANGE_MAX = 100;

export async function anidreamEpisodes(id: number): Promise<AnidreamEpisode[]> {
	const kept = episodeCache.get(id);
	if (kept && Date.now() - kept.at < 30 * MINUTE) return kept.episodes;
	const summary = await call<EpisodeSummary>(EPISODE_SUMMARY, { id });
	const total = Number(summary?.total) || 0;
	if (!(total > 0) || total > 5000) return [];
	const ranges: [number, number][] = [];
	for (let from = 0; from <= total; from += RANGE_MAX) {
		ranges.push([from, Math.min(from + RANGE_MAX, total + 1)]);
	}
	// Every chunk must answer: a partial list would hide the rest of the show's copies.
	const answers = await Promise.all(ranges.map(([from, to]) =>
		call<unknown>(EPISODES, { id, from, to, sort: 'asc' })
	));
	const byNumber = new Map<number, AnidreamEpisode>();
	for (const range of answers) {
		if (!Array.isArray(range)) throw new Error('AniDream returned no episode range');
		for (const ep of range) {
			if (typeof ep === 'object' && ep !== null && Number.isInteger((ep as AnidreamEpisode).number) && (ep as AnidreamEpisode).number >= 0) {
				byNumber.set((ep as AnidreamEpisode).number, ep as AnidreamEpisode);
			}
		}
	}
	const episodes = [...byNumber.values()].sort((a, b) => a.number - b.number);
	// (An announced title can have a total but no episodes listed yet: nothing to play, not an error.)
	if (!episodes.length) return [];
	episodeCache.set(id, { at: Date.now(), episodes });
	return episodes;
}

export function anidreamShareKey(id: number, episode: number, kind: 'sub' | 'dub'): string {
	return `anidream:${id}:${episode}:${kind}`;
}

export function parseAnidreamShareKey(shareKey: string): { id: number; episode: number; kind: 'sub' | 'dub' } | null {
	const match = /^anidream:(\d+):(\d+):(sub|dub)$/.exec(shareKey);
	return match ? { id: Number(match[1]), episode: Number(match[2]), kind: match[3] as 'sub' | 'dub' } : null;
}

export function anidreamCopies(id: number, episode: number, has: { sub: boolean; dub: boolean }): FileOption[] {
	const files: FileOption[] = [];
	if (has.sub) files.push({
		fid: -71, quality: '1080p', size: '', source: 'AniDream', audio: 'Japanese',
		name: 'AniDream · Japanese audio', shareKey: anidreamShareKey(id, episode, 'sub')
	});
	if (has.dub) files.push({
		fid: -72, quality: '1080p', size: '', source: 'AniDream', audio: 'English',
		name: 'AniDream · English dub', shareKey: anidreamShareKey(id, episode, 'dub')
	});
	return files;
}

const streamCache = new Map<string, { until: number; url: string }>();
export async function anidreamStream(shareKey: string, refresh = false): Promise<{ url: string; why: string }> {
	const parsed = parseAnidreamShareKey(shareKey);
	if (!parsed) return { url: '', why: '' };
	const kept = streamCache.get(shareKey);
	if (kept && !refresh && Date.now() < kept.until) return { url: kept.url, why: '' };
	try {
		const answer = await call<{ ok?: boolean; code?: string; message?: string; data?: { streamUrl?: string } }>(
			PLAYBACK, { anilistId: parsed.id, episode: parsed.episode, dub: parsed.kind === 'dub', server: 2 }, 15000
		);
		if (!answer?.ok || !answer.data?.streamUrl) return { url: '', why: answer?.message || answer?.code || 'No stream URL' };
		const url = answer.data.streamUrl;
		if (!/^https:\/\//.test(url) || !/\.m3u8(?:\?|$)/i.test(url)) return { url: '', why: 'Unexpected stream URL' };
		trustVideoHost(url, 'flixcloud');
		streamCache.set(shareKey, { until: Date.now() + 15 * MINUTE, url });
		return { url, why: '' };
	} catch (error) {
		return { url: '', why: error instanceof Error ? error.message : String(error) };
	}
}
