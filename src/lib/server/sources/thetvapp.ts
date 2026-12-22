/**
 * Live TV from TheTVApp: a third source for live sports. Its schedule is server-rendered HTML
 * (no API), and its event pages use an iframe embed for the stream. electronLiveCapture opens
 * the event page and captures the HLS playlist the iframe loads.
 *
 * - Schedule: GET https://thetvapp.plus/ — games listed as links to /tv-live/{league}/{teams}/{id}.
 * - Event: https://thetvapp.plus/tv-live/{league}/{teams}/{id} — iframe at gooz.aapmains.net.
 *
 * Channel IDs are synthetic (2000000+), hashed from the event path so they're stable and don't
 * collide with DaddyLive's (1–999) or cdnlivetv's (100000–999999).
 */
import { electronLiveCapture } from '../electron-fetch';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { gameEnds, sportOf, type LiveGame, type Sport } from '$lib/live';

const SITE = 'https://thetvapp.plus';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

function hashId(path: string): number {
	let h = 0;
	for (let i = 0; i < path.length; i++) h = (Math.imul(31, h) + path.charCodeAt(i)) | 0;
	return 2000000 + ((h >>> 0) % 1000000);
}

export function isTvAppChannel(id: number): boolean {
	return id >= 2000000 && id < 3000000;
}

const idToPage = new Map<number, string>();

// --- Schedule ---

let scheduled: { at: number; games: LiveGame[] } | null = null;
const SCHEDULE_KEEP = 20 * 60 * 1000;
const KEPT_SCHEDULE = 'tvapp-schedule';
const DAY = 24 * 60 * 60 * 1000;

let trouble = '';
export function tvAppLiveState() {
	return { trouble, games: scheduled?.games.length ?? 0, scheduleAt: scheduled?.at ?? null };
}

const LEAGUE_SPORT: Record<string, Sport> = {
	nfl: 'football',
	nba: 'basketball',
	nhl: 'hockey',
	mlb: 'baseball',
	'copa-del-rey': 'soccer',
	'efl-cup': 'soccer',
	'uefa-conference-league': 'soccer',
	ncaa: 'basketball',
	'premier-league': 'soccer',
	laliga: 'soccer',
	'serie-a': 'soccer',
	championship: 'soccer',
	mls: 'soccer',
	'mls-playoffs': 'soccer',
	ncaaf: 'football',
	'cfb-streams': 'football',
	ncaab: 'basketball',
	'ncaab-streams': 'basketball',
	'ncaa-women': 'basketball',
	f1: 'motorsport',
	'f1-streams': 'motorsport',
	wwe: 'fighting',
	'wwe-streams': 'fighting',
	boxing: 'fighting',
	'boxing-streams': 'fighting',
	mma: 'fighting',
	'mma-streams': 'fighting',
	soccer: 'soccer',
	'soccer-streams': 'soccer'
};

const LEAGUE_LABEL: Record<string, string> = {
	nfl: 'NFL',
	nba: 'NBA',
	nhl: 'NHL',
	mlb: 'MLB',
	'copa-del-rey': 'Copa del Rey',
	'efl-cup': 'EFL Cup',
	'uefa-conference-league': 'UEFA Conference League',
	ncaa: 'NCAA',
	'premier-league': 'Premier League',
	laliga: 'LaLiga',
	'serie-a': 'Serie A',
	championship: 'Championship',
	mls: 'MLS',
	'mls-playoffs': 'MLS Playoffs',
	ncaaf: 'NCAAF',
	ncaab: 'NCAA Men',
	'ncaa-women': 'NCAA Women',
	f1: 'F1',
	wwe: 'WWE',
	boxing: 'Boxing',
	mma: 'MMA',
	soccer: 'Soccer'
};

function keptCopy<T>(key: string): { at: number; value: T } | null {
	try {
		const kept = getOrderCache(key);
		return kept ? { at: kept.at, value: kept.value as T } : null;
	} catch {
		return null;
	}
}

type CachedTvAppSchedule = { games: LiveGame[]; pages: [number, string][] };

export async function tvAppSchedule(): Promise<LiveGame[]> {
	if (!scheduled) {
		const kept = keptCopy<LiveGame[] | CachedTvAppSchedule>(KEPT_SCHEDULE);
		if (kept?.value) {
			if (!Array.isArray(kept.value) && kept.value.games?.length && Array.isArray(kept.value.pages)) {
				scheduled = { at: kept.at, games: kept.value.games };
				for (const [id, page] of kept.value.pages) idToPage.set(id, page);
			}
		}
	}
	if (scheduled && Date.now() - scheduled.at < SCHEDULE_KEEP) return current(scheduled.games);
	if (scheduled) {
		scheduling ??= fetchSchedule().finally(() => (scheduling = null));
		// Answer at once with what's kept; never wait the full fetch for a stale empty list.
		return current(scheduled.games);
	}
	await (scheduling ??= fetchSchedule().finally(() => (scheduling = null)));
	return current((scheduled as { games: LiveGame[] } | null)?.games ?? []);
}

let scheduling: Promise<void> | null = null;

async function fetchSchedule(): Promise<void> {
	try {
		const resp = await fetch(SITE, {
			headers: { 'User-Agent': UA },
			signal: AbortSignal.timeout(20_000)
		});
		if (!resp.ok) {
			trouble = `schedule: HTTP ${resp.status} (${new Date().toISOString()})`;
			return;
		}
		const html = await resp.text();
		const games = parseSchedule(html);
		if (games.length) {
			scheduled = { at: Date.now(), games };
			saveOrderCache(KEPT_SCHEDULE, { games, pages: [...idToPage.entries()] }, scheduled.at);
			trouble = '';
		} else {
			trouble = `schedule: no games (${new Date().toISOString()})`;
		}
	} catch (e) {
		trouble = `schedule: ${(e as Error)?.message ?? e} (${new Date().toISOString()})`;
	}
}

function parseSchedule(html: string): LiveGame[] {
	const games: LiveGame[] = [];
	const seen = new Set<string>();
	const linkRe = /<a[^>]*href="((?:https?:\/\/(?:[a-z0-9-]+\.)?thetvapp\.plus)?)\/tv-live\/([^/]+)\/([^/]+)\/(\d+)"[^>]*>([\s\S]*?)<\/a>/gi;
	let m: RegExpExecArray | null;

	while ((m = linkRe.exec(html)) !== null) {
		const origin = m[1] || SITE;
		const league = m[2];
		const teamsSlug = m[3];
		const eventId = m[4];
		const inner = m[5];
		if (seen.has(eventId)) continue;
		seen.add(eventId);

		const text = inner.replace(/<[^>]+>/g, ' ')
			.replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"')
			.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
			.replace(/\s+/g, ' ').trim();

		const title = extractTitle(text);
		if (!title) continue;

		const isLive = /●\s*LIVE/i.test(text);
		let start: number;
		if (isLive) {
			start = Date.now() - 30 * 60 * 1000;
		} else {
			start = parseEasternTime(text);
			if (!start) continue;
		}

		const sport: Sport = LEAGUE_SPORT[league] ?? sportOf(title) ?? 'other';
		const eventPath = `/tv-live/${league}/${teamsSlug}/${eventId}`;
		const channelId = hashId(eventPath);
		idToPage.set(channelId, `${origin}${eventPath}`);

		const prettyLeague = LEAGUE_LABEL[league] ?? league.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
		games.push({
			id: `tvapp-${eventId}`,
			sport,
			league: prettyLeague,
			title,
			start,
			channels: [{ id: channelId, name: 'TheTVApp' }]
		});
	}
	return games.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

function extractTitle(text: string): string | null {
	const vsIdx = text.indexOf(' vs ');
	if (vsIdx < 0) return null;
	const before = text.slice(0, vsIdx);
	const after = text.slice(vsIdx + 4);
	const team2End = after.search(/\s+(?:●|\d{1,2}:\d{2}\s*[AP]M|Watch$)/i);
	const team2 = (team2End > 0 ? after.slice(0, team2End) : after.replace(/\s*Watch\s*$/i, '')).trim();
	let team1 = before
		.replace(/^[\s\p{Extended_Pictographic}\uFE0F]+/gu, '')
		.trim();
	for (const label of Object.values(LEAGUE_LABEL)) {
		if (team1.startsWith(label + ' ')) {
			team1 = team1.slice(label.length).trim();
			break;
		}
		if (team1.toLowerCase().startsWith(label.toLowerCase() + ' ')) {
			team1 = team1.slice(label.length).trim();
			break;
		}
	}
	if (!team1 || !team2) return null;
	return `${team1} vs ${team2}`;
}

function parseEasternTime(text: string): number {
	const timeMatch = /(\d{1,2}):(\d{2})\s*(AM|PM)\s*ET\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})/i.exec(text);
	if (!timeMatch) return 0;
	let hours = Number(timeMatch[1]);
	const minutes = Number(timeMatch[2]);
	const ampm = timeMatch[3].toUpperCase();
	const monthStr = timeMatch[4];
	const day = Number(timeMatch[5]);
	if (ampm === 'PM' && hours !== 12) hours += 12;
	if (ampm === 'AM' && hours === 12) hours = 0;
	const months: Record<string, number> = {
		jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
		jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
	};
	const month = months[monthStr.slice(0, 3).toLowerCase()];
	if (month === undefined) return 0;
	const year = new Date().getUTCFullYear();
	const isEST = month <= 1 || month >= 10;
	const utcHours = hours + (isEST ? 5 : 4);
	const ts = Date.UTC(year, month, day, utcHours, minutes);
	if (ts < Date.now() - 7 * DAY) return Date.UTC(year + 1, month, day, utcHours, minutes);
	return ts;
}

const current = (games: LiveGame[]) => {
	const now = Date.now();
	return games.filter((game) => gameEnds(game) > now && game.start < now + 1.5 * DAY);
};

// --- Stream capture ---

type Link = { url: string; headers: Record<string, string>; until: number };
const links = new Map<number, Link>();
const asking = new Map<number, Promise<Link | null>>();

export async function tvAppLiveLink(id: number, fresh = false): Promise<Link | null> {
	const kept = links.get(id);
	const left = kept ? kept.until - Date.now() : 0;
	if (kept && !fresh && left > 5_000) {
		if (left < 40_000) void askStream(id);
		return kept;
	}
	return (await askStream(id)) ?? (kept && kept.until > Date.now() ? kept : null);
}

export function tvAppLiveTrouble(id: number) {
	links.delete(id);
}

function askStream(id: number): Promise<Link | null> {
	const already = asking.get(id);
	if (already) return already;
	const look = (async () => {
		let page = idToPage.get(id);
		if (!page) {
			await (scheduling ??= fetchSchedule().finally(() => (scheduling = null)));
			page = idToPage.get(id);
		}
		if (!page) return null;
		const found = await electronLiveCapture(page, `${new URL(page).origin}/`);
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
