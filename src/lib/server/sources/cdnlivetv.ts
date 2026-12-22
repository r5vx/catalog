/**
 * Live TV from cdnlivetv.is: a second source for live sports, adding channels DaddyLive doesn't
 * have. Its API gives a JSON schedule (no HTML scraping) and 405 channels. The player pages work
 * the same way as DaddyLive's: opened out of sight, the playlist address captured with its headers.
 *
 * - Schedule: GET /api/v1/events/sports/?user=cdnlivetv&plan=free — games per sport, with channels.
 * - Channels: GET /api/v1/channels/?user=cdnlivetv&plan=free — 405 channels, each with a player URL.
 * - Player: https://cdnlivetv.tv/api/v1/channels/player/?name=<name>&... — stream captured from here.
 *
 * Channel IDs are synthetic (100000+), hashed from the channel name so they're stable across
 * restarts and don't collide with DaddyLive's (1–999). The playlist endpoint routes by range.
 */
import { electronLiveCapture } from '../electron-fetch';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { gameEnds, sportOf, type LiveGame, type Sport } from '$lib/live';

const API = 'https://api.cdnlivetv.is/api/v1';
const PLAYER_BASE = 'https://cdnlivetv.tv/api/v1/channels/player/';
const PARAMS = 'user=cdnlivetv&plan=free';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/** Stable numeric ID for a channel name: 100000–999999, won't collide with DaddyLive's. */
function hashId(name: string): number {
	let h = 0;
	for (let i = 0; i < name.length; i++) h = (Math.imul(31, h) + name.charCodeAt(i)) | 0;
	return 100000 + ((h >>> 0) % 900000);
}

/** Look up a channel's player URL from its synthetic ID. */
const idToPlayer = new Map<number, string>();

/** Is this channel ID one of ours? */
export function isCdnChannel(id: number): boolean {
	return id >= 100000 && id < 1000000;
}

// --- Schedule ---

let scheduled: { at: number; games: LiveGame[] } | null = null;
const SCHEDULE_KEEP = 20 * 60 * 1000;
const KEPT_SCHEDULE = 'cdn-schedule';
const DAY = 24 * 60 * 60 * 1000;

let trouble = '';
export function cdnLiveState() {
	return { trouble, games: scheduled?.games.length ?? 0, scheduleAt: scheduled?.at ?? null };
}

const SPORT_MAP: Record<string, Sport> = {
	Soccer: 'soccer',
	NFL: 'football',
	NBA: 'basketball',
	NHL: 'hockey',
	MLB: 'baseball',
	NCAA: 'football',
	NCAAW: 'basketball',
	Basketball: 'basketball',
	Hockey: 'hockey',
	Tennis: 'tennis',
	Golf: 'golf',
	UFC: 'fighting',
	MMA: 'fighting',
	WWE: 'fighting',
	Boxing: 'fighting',
	Cricket: 'cricket',
	Rugby: 'rugby',
	Motorsport: 'motorsport',
	Cycling: 'motorsport',
	Badminton: 'badminton',
	Volleyball: 'other',
	Handball: 'other',
	Darts: 'darts',
	Futsal: 'soccer',
	'Horse Racing': 'other',
	'Winter Sports': 'olympics',
	Football: 'soccer'
};

function keptCopy<T>(key: string): { at: number; value: T } | null {
	try {
		const kept = getOrderCache(key);
		return kept ? { at: kept.at, value: kept.value as T } : null;
	} catch {
		return null;
	}
}

type CachedCdnSchedule = { games: LiveGame[]; urls: [number, string][] };

export async function cdnSchedule(): Promise<LiveGame[]> {
	if (!scheduled) {
		const kept = keptCopy<LiveGame[] | CachedCdnSchedule>(KEPT_SCHEDULE);
		if (kept?.value) {
			const games = Array.isArray(kept.value) ? kept.value : kept.value.games;
			if (games?.length) {
				scheduled = { at: kept.at, games };
				if (!Array.isArray(kept.value) && Array.isArray(kept.value.urls)) {
					for (const [id, url] of kept.value.urls) idToPlayer.set(id, url);
				} else {
					for (const g of games) {
						for (const ch of g.channels) {
							if (!idToPlayer.has(ch.id)) idToPlayer.set(ch.id, `${PLAYER_BASE}?name=${encodeURIComponent(ch.name)}&${PARAMS}`);
						}
					}
				}
			}
		}
	}
	if (scheduled && Date.now() - scheduled.at < SCHEDULE_KEEP) return current(scheduled.games);
	if (scheduled) {
		scheduling ??= fetchSchedule().finally(() => (scheduling = null));
		// Answer with what's kept at once; even an empty current list (all old games ended) must
		// not hold the guide or /api/live/game for the whole fetch timeout.
		return current(scheduled.games);
	}
	await (scheduling ??= fetchSchedule().finally(() => (scheduling = null)));
	return current((scheduled as { games: LiveGame[] } | null)?.games ?? []);
}

let scheduling: Promise<void> | null = null;

async function fetchSchedule(): Promise<void> {
	try {
		const resp = await fetch(`${API}/events/sports/?${PARAMS}`, {
			headers: { 'User-Agent': UA },
			signal: AbortSignal.timeout(20_000)
		});
		if (!resp.ok) {
			trouble = `schedule: HTTP ${resp.status} (${new Date().toISOString()})`;
			return;
		}
		const data = (await resp.json()) as Record<string, unknown>;
		const root = (data['cdn-live-tv'] ?? data) as Record<string, unknown>;
		const games = parseSchedule(root);
		if (games.length) {
			scheduled = { at: Date.now(), games };
			saveOrderCache(KEPT_SCHEDULE, { games, urls: [...idToPlayer.entries()] }, scheduled.at);
			trouble = '';
		} else {
			trouble = `schedule: no games (${new Date().toISOString()})`;
		}
	} catch (e) {
		trouble = `schedule: ${(e as Error)?.message ?? e} (${new Date().toISOString()})`;
	}
}

type CdnEvent = {
	gameID?: string;
	event?: string;
	homeTeam?: string;
	awayTeam?: string;
	time?: string;
	tournament?: string;
	country?: string;
	status?: string;
	start?: string;
	end?: string;
	channels?: { id?: string; channel_name?: string; channel_code?: string; url?: string }[];
};

function parseSchedule(root: Record<string, unknown>): LiveGame[] {
	const games: LiveGame[] = [];
	const seen = new Set<string>();
	for (const [key, value] of Object.entries(root)) {
		if (!Array.isArray(value)) continue;
		const sportKey = key;
		for (const raw of value as CdnEvent[]) {
			if (!raw.gameID || !raw.event) continue;
			if (raw.status === 'CANC') continue;
			const sport: Sport = SPORT_MAP[sportKey] ?? sportOf(raw.tournament ?? '') ?? sportOf(raw.event ?? '') ?? 'other';
			const title = raw.event.trim();
			if (!title || seen.has(raw.gameID)) continue;
			seen.add(raw.gameID);

			const start = parseTime(raw.start ?? '');
			if (!start) continue;

			const channels: { id: number; name: string }[] = [];
			for (const ch of raw.channels ?? []) {
				if (!ch.channel_name) continue;
				const name = ch.channel_name.trim();
				const id = hashId(name);
				if (!channels.some((c) => c.id === id)) {
					channels.push({ id, name });
					if (ch.url) idToPlayer.set(id, ch.url);
					else idToPlayer.set(id, `${PLAYER_BASE}?name=${encodeURIComponent(name)}&${PARAMS}`);
				}
			}

			const league = raw.tournament?.trim() ?? '';
			const id = `cdn-${raw.gameID}`;
			games.push({ id, sport, league, title, start, channels });
		}
	}
	return games.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

/** "2026-12-06 18:00" → timestamp (UTC). */
function parseTime(text: string): number {
	if (!text) return 0;
	const m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})/.exec(text);
	if (!m) return 0;
	return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

const current = (games: LiveGame[]) => {
	const now = Date.now();
	return games.filter((game) => gameEnds(game) > now && game.start < now + 1.5 * DAY);
};

// --- Stream capture ---

type Link = { url: string; headers: Record<string, string>; until: number };
const links = new Map<number, Link>();
const asking = new Map<number, Promise<Link | null>>();
const MARGIN_MS = 40_000;

export async function cdnLiveLink(id: number, fresh = false): Promise<Link | null> {
	const kept = links.get(id);
	const left = kept ? kept.until - Date.now() : 0;
	if (kept && !fresh && left > 5_000) {
		if (left < MARGIN_MS) void askStream(id);
		return kept;
	}
	return (await askStream(id)) ?? (kept && kept.until > Date.now() ? kept : null);
}

const playerFor = new Map<number, number>();
const PLAYER_SERVERS = ['', 'player2', 'player3'];

export function cdnLiveTrouble(id: number) {
	playerFor.set(id, ((playerFor.get(id) ?? 0) + 1) % PLAYER_SERVERS.length);
	links.delete(id);
}

function askStream(id: number): Promise<Link | null> {
	const already = asking.get(id);
	if (already) return already;
	const look = (async () => {
		let baseUrl = idToPlayer.get(id);
		if (!baseUrl) {
			await (scheduling ??= fetchSchedule().finally(() => (scheduling = null)));
			baseUrl = idToPlayer.get(id);
		}
		if (!baseUrl) return null;
		const page = baseUrl;
		const found = await electronLiveCapture(page, 'https://cdnlivetv.tv/');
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
	asking.set(id, look);
	return look;
}

// --- Game merging ---

/**
 * Merge cdnlivetv games into DaddyLive's: same sport + similar teams + close start time → one
 * game with channels from both. cdnlivetv channels are added to the matched DaddyLive game.
 * Unmatched cdnlivetv games are added as new entries.
 */
export function mergeGames(daddyGames: LiveGame[], cdnGames: LiveGame[]): LiveGame[] {
	const merged = daddyGames.map((g) => ({ ...g, channels: [...g.channels] }));
	const used = new Set<string>();

	for (const cdnGame of cdnGames) {
		const match = merged.find(
			(g) =>
				!used.has(g.id) &&
				g.sport === cdnGame.sport &&
				Math.abs(g.start - cdnGame.start) < 30 * 60 * 1000 &&
				teamsMatch(g.title, cdnGame.title)
		);
		if (match) {
			used.add(match.id);
			for (const ch of cdnGame.channels) {
				if (!match.channels.some((c) => c.id === ch.id)) match.channels.push(ch);
			}
		} else if (cdnGame.channels.length) {
			merged.push(cdnGame);
		}
	}
	return merged.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

/** Whether two game titles refer to the same matchup ("A vs B" ↔ "A vs B" or "B vs A"). */
function teamsMatch(a: string, b: string): boolean {
	const teamsA = extractTeams(a);
	const teamsB = extractTeams(b);
	if (!teamsA || !teamsB) return normalize(a) === normalize(b);
	return (
		(fuzzyMatch(teamsA[0], teamsB[0]) && fuzzyMatch(teamsA[1], teamsB[1])) ||
		(fuzzyMatch(teamsA[0], teamsB[1]) && fuzzyMatch(teamsA[1], teamsB[0]))
	);
}

function extractTeams(title: string): [string, string] | null {
	const split = title.split(/\s+vs\.?\s+/i);
	if (split.length !== 2) return null;
	return [normalize(split[0]), normalize(split[1])];
}

const normalize = (text: string) =>
	text
		.toLowerCase()
		.replace(/\b(fc|sc|cf|afc|bc)\b/g, '')
		.replace(/[^a-z0-9 ]/g, '')
		.replace(/\s+/g, ' ')
		.trim();

/** Two team names match if one contains the other (handles "Detroit Lions" vs "Lions"). */
function fuzzyMatch(a: string, b: string): boolean {
	if (!a || !b) return false;
	return a === b || a.includes(b) || b.includes(a);
}
