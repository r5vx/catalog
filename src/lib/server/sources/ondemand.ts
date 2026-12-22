/**
 * Live TV from OnDemand (ondemand.st / 90minutes.pro), another FMHY-listed source.
 *
 * - Schedule: GET https://ondemand.st/papi/api/streams — categories of streams with name, league,
 *   start/end times and named HLS sources. Each source's `embed` is its player URL.
 * - Player: the embed needs the ordinary Chrome UA. OnDemand puts it behind an ad-block "Retry"
 *   gate; captureLive clicks that, which asks /papi/ch-token and starts a tokenized HLS playlist.
 *
 * Channel IDs are synthetic (4000000–4999999), hashed from stream id + source id. One game can have
 * several channels (TNT Sports 2 UK, Sky Sport 2 NZ, …), so choose the named channel you want.
 */
import { electronLiveCapture } from '../electron-fetch';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { gameEnds, sportOf, type LiveGame, type Sport } from '$lib/live';

const API = 'https://ondemand.st/papi/api/streams';
const SITE = 'https://ondemand.st';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const SCHEDULE_KEEP = 20 * 60 * 1000;
const KEPT_SCHEDULE = 'ondemand-schedule';

function hashId(key: string): number {
	let h = 0;
	for (let i = 0; i < key.length; i++) h = (Math.imul(31, h) + key.charCodeAt(i)) | 0;
	return 4000000 + ((h >>> 0) % 1000000);
}

export function isOnDemandChannel(id: number): boolean {
	return id >= 4000000 && id < 5000000;
}

type OdSource = { source?: string; id?: string; name?: string; sd?: number; hd?: number; embed?: string };
type OdStream = { id?: string; name?: string; league?: string; starts_at?: number; ends_at?: number; category_name?: string; always_live?: number; sources?: OdSource[] };
type CachedSchedule = { games: LiveGame[]; sources: [number, string][] };

const idToEmbed = new Map<number, string>();
let scheduled: { at: number; games: LiveGame[] } | null = null;
let scheduling: Promise<void> | null = null;
let trouble = '';

export function onDemandLiveState() {
	return { trouble, games: scheduled?.games.length ?? 0, scheduleAt: scheduled?.at ?? null };
}

const SPORTS: Record<string, Sport> = {
	football: 'soccer',
	basketball: 'basketball',
	hockey: 'hockey',
	cricket: 'cricket',
	snooker: 'pool',
	darts: 'darts',
	'f1': 'motorsport',
	'motor-sports': 'motorsport',
	rugby: 'rugby',
	fight: 'fighting',
	handball: 'other',
	volleyball: 'other',
	'american-football': 'football'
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
 * OnDemand's live/upcoming streams, kept for 20 minutes. An old list answers at once while a new
 * one is fetched behind it, and a failed fetch does not block the next request for 25 s (it
 * stalled /api/live/game and the Live guide whenever OnDemand was slow or down).
 */
export async function onDemandSchedule(): Promise<LiveGame[]> {
	if (!scheduled) {
		const kept = keptCopy<CachedSchedule>(KEPT_SCHEDULE);
		if (kept?.value?.games?.length) {
			scheduled = { at: kept.at, games: kept.value.games };
			for (const [id, embed] of kept.value.sources ?? []) idToEmbed.set(id, embed);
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
		const resp = await fetch(API, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(25_000) });
		if (!resp.ok) {
			trouble = `/papi/api/streams: HTTP ${resp.status} (${new Date().toISOString()})`;
			return;
		}
		const data = (await resp.json()) as { streams?: { category?: string; streams?: OdStream[] }[] };
		const games: LiveGame[] = [];
		const seen = new Set<number>();
		for (const group of data.streams ?? []) {
			for (const stream of group.streams ?? []) {
				if (!stream.id || !stream.name) continue;
				const start = Number(stream.starts_at) * 1000;
				if (!Number.isFinite(start) || start <= 0) continue;
				const sources = (stream.sources ?? []).filter((source) => source.name && source.embed);
				if (!sources.length) continue;
				const channels: { id: number; name: string }[] = [];
				for (const source of sources) {
					const id = hashId(`${stream.id}|${source.id ?? source.name}`);
					if (seen.has(id)) continue;
					seen.add(id);
					idToEmbed.set(id, new URL(source.embed!, SITE).href);
					channels.push({ id, name: source.name!.trim() });
				}
				if (!channels.length) continue;
				const game: LiveGame = {
					id: `od-${stream.id}`,
					sport: SPORTS[stream.category_name ?? group.category ?? ''] ?? sportOf(`${stream.league ?? ''} ${stream.name}`) ?? 'other',
					league: String(stream.league ?? '').trim(),
					title: stream.name.trim(),
					start,
					channels
				};
				games.push(game);
			}
		}
		if (games.length) {
			scheduled = { at: Date.now(), games };
			saveOrderCache(KEPT_SCHEDULE, { games, sources: [...idToEmbed] } satisfies CachedSchedule, scheduled.at);
			trouble = '';
			lastTry = 0;
		} else trouble = `/papi/api/streams: no streams in the answer (${new Date().toISOString()})`;
	} catch (error) {
		trouble = `/papi/api/streams: ${String((error as Error)?.message ?? error)} (${new Date().toISOString()})`;
	}
}

type Link = { url: string; headers: Record<string, string>; until: number };
const links = new Map<number, Link>();
const asking = new Map<number, Promise<Link | null>>();

export async function onDemandLiveLink(id: number, fresh = false): Promise<Link | null> {
	const kept = links.get(id);
	const left = kept ? kept.until - Date.now() : 0;
	if (kept && !fresh && left > 5_000) {
		if (left < 40_000) void askStream(id);
		return kept;
	}
	return (await askStream(id)) ?? (kept && kept.until > Date.now() ? kept : null);
}

export function onDemandLiveTrouble(id: number) {
	links.delete(id);
}

function askStream(id: number): Promise<Link | null> {
	const already = asking.get(id);
	if (already) return already;
	const look = (async () => {
		let embed = idToEmbed.get(id);
		if (!embed) {
			await onDemandSchedule().catch(() => []);
			embed = idToEmbed.get(id);
		}
		if (!embed) return null;
		const found = await electronLiveCapture(embed, `${SITE}/`);
		if (!found?.url) return null;
		const headers = { 'User-Agent': UA, ...found.headers };
		const expires = Number(/[?&](?:t|e)=(\d+)/.exec(found.url)?.[1]) * 1000;
		return { url: found.url, headers, until: expires > Date.now() ? expires : Date.now() + 120_000 };
	})()
		.then((link) => {
			if (link) links.set(id, link);
			return link;
		})
		.finally(() => asking.delete(id));
	return look;
}
