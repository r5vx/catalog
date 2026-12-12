import { getOrderCache, saveOrderCache } from '../db/queries';
import { isPublisherReplay, sports, type SportsReplay } from './replayRules';
import { videoListing } from './videoListing';
import channelIds from './replay-channels.json';

/**
 * New full games from the official replay channels, added to Live TV → Replays by themselves
 * (owner, 2026-12-10: "if it says full game replay or something it auto gets added to the replays
 * section and gets sorted"). The big list (data/sports-replays.json) was made once, up to 2026-11-29.
 *
 * Every 3 hours each channel's newest-uploads feed is read (YouTube's own feed of a channel's last
 * 15 uploads: no key, one small request each; busy channels like the NBA's upload 15 in under a day,
 * so once a day would miss games). An upload is kept when its title passes the same rules as the
 * list (replayRules.ts: "full game", "full match", "vs" on the esports and MLB channels, never
 * highlights, recaps, previews…) and its page says it plays and runs at least 20 minutes. Its sport
 * is its channel's. Kept in watch_order_cache "replays-new", newest 5,000.
 *
 * Channel ids (replay-channels.json) come from scripts/dev/replay-channel-ids.mjs.
 */
const KEY = 'replays-new';
const EVERY = 3 * 60 * 60 * 1000;
const MOST = 5000;
/** Uploads already looked at (kept or not), so each one's page is read once. */
const SEEN_MOST = 20000;
const MIN_SECONDS = 20 * 60;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

type Kept = { rows: SportsReplay[]; seen: string[]; checkedAt: number };

let kept: Kept | null = null;
let version = 0;

function load(): Kept {
	if (kept) return kept;
	const saved = getOrderCache(KEY)?.value as Partial<Kept> | undefined;
	kept = { rows: Array.isArray(saved?.rows) ? saved.rows : [], seen: Array.isArray(saved?.seen) ? saved.seen : [], checkedAt: Number(saved?.checkedAt) || 0 };
	version++;
	return kept;
}

/** The replays found so far, and a number that changes when they do (publisherReplays.ts takes them in). */
export function newReplays(): { version: number; rows: SportsReplay[] } {
	const k = load();
	return { version, rows: k.rows };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unescape(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code: string) => {
		if (code[0] === '#') return String.fromCodePoint(code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
		return ENTITIES[code.toLowerCase()] ?? whole;
	});
}

/** A channel's newest uploads: id, title and the day it went up. */
async function newestUploads(channelId: string): Promise<{ videoId: string; title: string; date: string }[]> {
	const response = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
	if (!response.ok) return [];
	const xml = await response.text();
	return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, entry]) => {
		const videoId = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
		const title = entry.match(/<title>([^<]*)<\/title>/)?.[1];
		const date = entry.match(/<published>(\d{4}-\d{2}-\d{2})/)?.[1];
		return videoId && title && date ? [{ videoId, title: unescape(title).trim(), date }] : [];
	});
}

/**
 * Whether the upload plays and is long enough. 'later': a live stream not over yet (asked again
 * next time, not marked seen).
 */
async function playsLongEnough(videoId: string): Promise<{ ok: boolean; later?: boolean; seconds?: number }> {
	const response = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }, signal: AbortSignal.timeout(20000) });
	if (!response.ok) return { ok: false, later: true };
	const html = await response.text();
	const status = html.match(/"playabilityStatus":\{"status":"(\w+)"/)?.[1];
	if (/"isUpcoming":true/.test(html) || /"isLive":true/.test(html)) return { ok: false, later: true };
	const seconds = Number(html.match(/"lengthSeconds":"(\d+)"/)?.[1] ?? 0);
	if (!status) return { ok: false, later: true };
	return { ok: status === 'OK' && seconds >= MIN_SECONDS, seconds };
}

/**
 * Which game an esports upload is, from its title, named as the list names them (ESL's archive
 * channel has Counter-Strike, Dota 2, StarCraft and more; its default would call them all CS2).
 * Undefined: the channel's own (publisherReplays.ts KINDS).
 */
const GAMES: [RegExp, string][] = [
	[/\bdota ?2\b/i, 'Dota 2'],
	[/\bcs ?2\b|counter-?strike|\bcs:? ?go\b/i, 'Counter-Strike 2'],
	[/starcraft|\bsc2\b/i, 'StarCraft'],
	[/warcraft/i, 'Warcraft'],
	[/league of legends|\blol\b|\blck\b|\blec\b/i, 'League of Legends'],
	[/hearthstone/i, 'Hearthstone'],
	[/rainbow six|\br6\b/i, 'Rainbow Six Siege'],
	[/rocket league|\brlcs\b/i, 'Rocket League'],
	[/street fighter|\bsf6\b/i, 'Street Fighter'],
	[/tekken/i, 'Tekken'],
	[/\bsmash\b|\bssbu\b|\bmelee\b/i, 'Super Smash Bros.'],
	[/\bhalo\b/i, 'Halo'],
	[/\bpubg\b/i, 'PUBG'],
	[/battlefield/i, 'Battlefield']
];
function gameOf(channel: string, title: string): string | undefined {
	if (sports[channel] !== 'esports') return undefined;
	return GAMES.find(([words]) => words.test(title))?.[1];
}

let running = false;

/** One round over every channel. Returns how many replays were added. */
export async function checkNewReplays(): Promise<number> {
	if (running) return 0;
	running = true;
	try {
		const k = load();
		const seen = new Set(k.seen);
		const have = new Set(k.rows.map((r) => r.videoId));
		const found: SportsReplay[] = [];
		const entries = Object.entries(channelIds as Record<string, string>).filter(([name]) => sports[name]);
		// A few channels at a time, with a short pause, so it never looks like a flood.
		for (let i = 0; i < entries.length; i += 4) {
			await Promise.all(
				entries.slice(i, i + 4).map(async ([channel, id]) => {
					const uploads = await newestUploads(id).catch(() => []);
					for (const upload of uploads) {
						if (seen.has(upload.videoId) || have.has(upload.videoId)) continue;
						const work = { videoId: upload.videoId, title: `${upload.date} — ${upload.title}`, year: Number(upload.date.slice(0, 4)), type: 'replay' as const, channel, uploadTitle: upload.title };
						if (!isPublisherReplay(work)) {
							seen.add(upload.videoId);
							continue;
						}
						const check: { ok: boolean; later?: boolean; seconds?: number } = await playsLongEnough(upload.videoId).catch(() => ({ ok: false, later: true }));
						if (check.later) continue;
						seen.add(upload.videoId);
						// (Embedding turned off by its channel: Replays never shows those, videoListing.ts.)
						if (check.ok && (await videoListing(upload.videoId)) === 'unavailable') continue;
						if (check.ok) found.push({ videoId: upload.videoId, channel, uploadTitle: upload.title, date: upload.date, sport: sports[channel], seconds: check.seconds, ...(gameOf(channel, upload.title) ? { game: gameOf(channel, upload.title) } : {}) });
					}
				})
			);
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
		const rows = [...found, ...k.rows].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, MOST);
		kept = { rows, seen: [...seen].slice(-SEEN_MOST), checkedAt: Date.now() };
		saveOrderCache(KEY, kept, Date.now());
		if (found.length) {
			version++;
			console.log(`[replays] ${found.length} new full games from the channels`);
		}
		return found.length;
	} finally {
		running = false;
	}
}

/** From startup: the first round 3 minutes in (or when 3 hours have gone by since the last), then every 3 hours. */
export function scheduleNewReplays(): void {
	const since = Date.now() - load().checkedAt;
	const first = Math.max(3 * 60 * 1000, EVERY - since);
	setTimeout(() => {
		void checkNewReplays().catch((error) => console.error('[replays]', error));
		setInterval(() => void checkNewReplays().catch((error) => console.error('[replays]', error)), EVERY).unref?.();
	}, first).unref?.();
}
