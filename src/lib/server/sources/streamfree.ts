/**
 * Live TV from StreamFree (streamfree.top / strmfree.st), another FMHY-listed live sports source.
 *
 * - Schedule: GET https://streamfree.top/streams — categories of events with name, teams, league,
 *   start timestamp and a stream_key.
 * - Sources: GET https://streamfree.top/api/v1/sources/<stream_key> — embed URLs ({quality,url,live}).
 * - Player: the chosen embed page loads an HLS playlist; electronLiveCapture reads it from there.
 *
 * Channel IDs are synthetic (3000000–3999999), hashed from the stream key so they are stable and
 * stay clear of DaddyLive's (1–999), cdnlivetv's (100000–999999) and TheTVApp's (2000000–2999999).
 */
import { electronLiveCapture } from '../electron-fetch';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { gameEnds, sportOf, type LiveGame, type Sport } from '$lib/live';

const SITE = 'https://streamfree.top';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const SCHEDULE_KEEP = 20 * 60 * 1000;
const KEPT_SCHEDULE = 'streamfree-schedule';

function hashId(key: string): number {
	let h = 0;
	for (let i = 0; i < key.length; i++) h = (Math.imul(31, h) + key.charCodeAt(i)) | 0;
	return 3000000 + ((h >>> 0) % 1000000);
}

export function isStreamFreeChannel(id: number): boolean {
	return id >= 3000000 && id < 4000000;
}

const idToKey = new Map<number, string>();
let scheduled: { at: number; games: LiveGame[] } | null = null;
let scheduling: Promise<void> | null = null;
let trouble = '';

export function streamFreeLiveState() {
	return { trouble, games: scheduled?.games.length ?? 0, scheduleAt: scheduled?.at ?? null };
}

type CachedSchedule = { games: LiveGame[]; keys: [number, string][] };
type SfStream = {
	id?: string;
	name?: string;
	stream_key?: string;
	match_timestamp?: number;
	category?: string;
	league?: string;
	is_external?: boolean;
};

const SPORTS: Record<string, Sport> = {
	soccer: 'soccer',
	basketball: 'basketball',
	hockey: 'hockey',
	combat: 'fighting',
	baseball: 'baseball',
	football: 'football',
	racing: 'motorsport',
	tennis: 'tennis',
	cricket: 'cricket'
};

function keptCopy<T>(key: string): { at: number; value: T } | null {
	try {
		const kept = getOrderCache(key);
		return kept ? { at: kept.at, value: kept.value as T } : null;
	} catch {
		return null;
	}
}

/** Last attempt at fetching (successful or not): a down site is retried once a minute, not every request. */
let lastTry = 0;
const RETRY_FAIL = 60_000;

/**
 * Upcoming and on-now StreamFree events, kept for 20 minutes. An old list answers at once while
 * a new one is fetched behind it, and a failed fetch leaves the old list in place without
 * blocking the next request for the full timeout (it held /api/live/game and the Live guide).
 */
export async function streamFreeSchedule(): Promise<LiveGame[]> {
	if (!scheduled) {
		const kept = keptCopy<CachedSchedule>(KEPT_SCHEDULE);
		if (kept?.value?.games?.length) {
			scheduled = { at: kept.at, games: kept.value.games };
			for (const [id, key] of kept.value.keys ?? []) idToKey.set(id, key);
		}
	}
	const stale = !scheduled || Date.now() - scheduled.at >= SCHEDULE_KEEP;
	if (stale && !scheduling && Date.now() - lastTry >= RETRY_FAIL) {
		lastTry = Date.now();
		scheduling = fetchSchedule().finally(() => (scheduling = null));
	}
	if (!scheduled) {
		if (scheduling) await scheduling;
	} else if (!current(scheduled.games).length && scheduling) {
		// Kept events have all ended: give a fresh list a moment, never the whole fetch timeout.
		await Promise.race([scheduling, new Promise<void>((done) => setTimeout(done, 1500).unref?.())]);
	}
	return current(scheduled?.games ?? []);
}

const current = (games: LiveGame[]) => {
	const now = Date.now();
	return games.filter((game) => gameEnds(game) > now && game.start < now + 1.5 * 24 * 60 * 60 * 1000);
};

async function fetchSchedule(): Promise<void> {
	try {
		const resp = await fetch(`${SITE}/streams`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
		if (!resp.ok) {
			trouble = `/streams: HTTP ${resp.status} (${new Date().toISOString()})`;
			return;
		}
		const data = (await resp.json()) as { streams?: Record<string, SfStream[]> };
		const games: LiveGame[] = [];
		const seen = new Set<number>();
		for (const [category, streams] of Object.entries(data.streams ?? {})) {
			if (!Array.isArray(streams)) continue;
			for (const stream of streams) {
				if (stream.is_external || !stream.name || !stream.stream_key) continue;
				const start = Number(stream.match_timestamp) * 1000;
				if (!Number.isFinite(start) || start <= 0) continue;
				const id = hashId(stream.stream_key);
				if (seen.has(id)) continue;
				seen.add(id);
				idToKey.set(id, stream.stream_key);
				games.push({
					id: `sf-${stream.stream_key}`,
					sport: SPORTS[category] ?? sportOf(stream.name) ?? 'other',
					league: String(stream.league ?? '').trim(),
					title: stream.name.trim(),
					start,
					channels: [{ id, name: 'StreamFree' }]
				});
			}
		}
		if (games.length) {
			scheduled = { at: Date.now(), games };
			saveOrderCache(KEPT_SCHEDULE, { games, keys: [...idToKey] } satisfies CachedSchedule, scheduled.at);
			trouble = '';
			lastTry = 0;
		} else trouble = `/streams: no events in the answer (${new Date().toISOString()})`;
	} catch (error) {
		trouble = `/streams: ${String((error as Error)?.message ?? error)} (${new Date().toISOString()})`;
	}
}

type Link = { url: string; headers: Record<string, string>; until: number };
const links = new Map<number, Link>();
const asking = new Map<number, Promise<Link | null>>();

export async function streamFreeLiveLink(id: number, fresh = false): Promise<Link | null> {
	const kept = links.get(id);
	const left = kept ? kept.until - Date.now() : 0;
	if (kept && !fresh && left > 5_000) {
		if (left < 40_000) void askStream(id);
		return kept;
	}
	return (await askStream(id)) ?? (kept && kept.until > Date.now() ? kept : null);
}

export function streamFreeLiveTrouble(id: number) {
	links.delete(id);
}

function askStream(id: number): Promise<Link | null> {
	const already = asking.get(id);
	if (already) return already;
	const look = (async () => {
		let key = idToKey.get(id);
		if (!key) {
			await streamFreeSchedule().catch(() => []);
			key = idToKey.get(id);
		}
		if (!key) return null;
		const resp = await fetch(`${SITE}/api/v1/sources/${encodeURIComponent(key)}`, { headers: { 'User-Agent': UA, Accept: 'application/json', Referer: `${SITE}/` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
		if (!resp?.ok) return null;
		const data = (await resp.json().catch(() => null)) as { sources?: { quality?: string; url?: string; live?: boolean }[] } | null;
		const sources = (data?.sources ?? []).filter((source) => source.url);
		const source = sources.find((item) => item.live) ?? sources[0];
		if (!source?.url) return null;
		const embed = new URL(source.url, SITE).href;
		const found = await electronLiveCapture(embed, `${SITE}/`);
		if (!found?.url) return null;
		const headers = { 'User-Agent': UA, ...found.headers };
		const expires = Number(/[?&]t=(\d+)/.exec(found.url)?.[1]) * 1000;
		return { url: found.url, headers, until: expires > Date.now() ? expires : Date.now() + 120_000 };
	})()
		.then((link) => {
			if (link) links.set(id, link);
			return link;
		})
		.finally(() => asking.delete(id));
	return look;
}
