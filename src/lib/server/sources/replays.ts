/**
 * Replays of past games (2026-10-25, owner's request: "live sports OR past replays"), played
 * in Catalog's own player, so without the sites' adverts. Picked from FMHY's Sports Replays
 * after trying them (2026-10-25):
 *
 * - **NFL-Video** (nfl-video.com: NFL, college football, CFL) and **Basketball-Video**
 *   (basketball-video.com: NBA, WNBA, college, Euroleague): the same kind of site. A game's page
 *   has "Server #1 (OK)", "Server #2 (DM)"… buttons, each to an advert page whose markup holds
 *   the real player: an ok.ru or Dailymotion one. ok.ru's player page carries the video's
 *   playlist address (`hlsManifestUrl`, up to 720p60; bound to the address that asked, so it
 *   plays through Catalog's relay). A game a few hours old may only have ok.ru's small "mobile"
 *   copy while ok.ru makes the rest: no playlist yet, so the next server is tried.
 *   Dailymotion: its metadata answer (`qualities.auto`).
 * - **SoccerFull** (soccerfull.net): soccer, each match a page with its versions ("Full Match in
 *   En", "Full Match"), each a plain playlist (/hls/<id>.m3u8) whose pieces are MPEG-TS hidden
 *   after a tiny picture (pictureVideo.ts unwraps them in the relay).
 *
 * Not used: WatchReplay (stopped mid-September), ReplayZone's list (its ok.ru and Dailymotion
 * copies stop at September 25 and were taken down; its soccer is SoccerFull's own), hosts that
 * need a click in their player (Filemoon, Byse).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeText } from '../pageText';
import { trustLiveHost, trustVideoHost } from '../relayHosts';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { findSoccerDays } from '../soccerDays';
import type { Sport } from '$lib/live';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

export type Replay = {
	/** From its page's address; "channel:<video>" for an official channel's (publisherReplays.ts). */
	id: string;
	sport: Sport;
	/** Or the channel. */
	league: string;
	title: string;
	/** "2026-10-24", when it's known. */
	date: string;
	/** Its day isn't known: about when, for its place in the list. */
	about?: string;
	poster: string | null;
	/** Its page on the site ('' for a channel's). */
	page: string;
	/** A channel's: all of what it was uploaded as. */
	upload?: string;
	/** An Internet Archive sports upload: the item and its one full-event video file. */
	archive?: { id: string; files: { name: string; label: string; seconds?: number }[] };
};

type Site = { origin: string; sport: Sport; pages: string[] };
const SITES: Site[] = [
	{ origin: 'https://nfl-video.com', sport: 'football', pages: ['/', '/?page2', '/?page3', '/?page4'] },
	{ origin: 'https://basketball-video.com', sport: 'basketball', pages: ['/', '/?page2', '/?page3', '/?page4'] }
];
const SOCCER = 'https://soccerfull.net';
const SOCCER_PAGES = ['/', '/cate/premier-league', '/cate/champions-league', '/cate/laliga', '/cate/serie-a', '/cate/bundesliga', '/cate/ligue-1', '/cate/europa-league'];

/** A page's text, '' when its site says there's none. Throws when the site doesn't answer, which says nothing about the page. */
async function pageAt(url: string, referer?: string): Promise<string> {
	const answer = await fetch(url, { headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) }, signal: AbortSignal.timeout(20_000) });
	if (answer.ok) return answer.text();
	if (answer.status === 401 || answer.status === 403 || answer.status === 429 || answer.status >= 500) throw new Error(`answered ${answer.status}`);
	return '';
}

/** (Some of their titles have their signs written out twice: "&amp;#39;".) */
const nameIn = (html: string) => decodeText(decodeText(html)).trim();

const idOf = (page: string) => createHash('sha1').update(page).digest('hex').slice(0, 12);
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** "… - October 24, 2026" (or "Octobe 9, 2026": the sites misspell) → "2026-10-24". */
function dateIn(title: string): string {
	const m = /([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(title);
	if (!m) return '';
	const month = MONTHS.findIndex((name) => name.startsWith(m[1].toLowerCase().slice(0, 3)));
	return month < 0 ? '' : `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

/** "Golden State Warriors vs Phoenix Suns - NBA - Full Game Replay - October 24, 2026" → the game alone. */
const tidyTitle = (title: string) =>
	title
		.replace(/\s*-\s*(Full (Game|Match|Show|Race) Replays?|Full Game).*$/i, '')
		.replace(/\s*-\s*(NBA|WNBA|NFL|NCAA[^-]*|College[^-]*)\s*$/i, '')
		.trim();

/** The day a replay is listed under. */
export const listedDay = (replay: Replay) => replay.date || replay.about || '';

const known = new Map<string, Replay>();
let listed: { at: number; replays: Replay[] } | null = null;
const KEEP = 30 * 60 * 1000;

/**
 * The NFL games from nfl-video's team archive pages, built once by
 * scripts/build-nfl-video-archive.mjs (data/nfl-video-archive.json: 2017-2026 and the Super
 * Bowls back to 2000): read here like the recent list, so searching a team finds old games
 * without asking the site for hundreds of pages on every refresh. Playing one asks its page
 * for the servers as a recent game does.
 */
let archived: Replay[] | null = null;
function archivedReplays(): Replay[] {
	if (archived) return archived;
	try {
		const dir = process.env.CATALOG_DATA ?? join(process.cwd(), 'data');
		const rows = JSON.parse(readFileSync(join(dir, 'nfl-video-archive.json'), 'utf8')) as Replay[];
		archived = Array.isArray(rows) ? rows.filter((r) => r && typeof r.id === 'string' && r.page && r.title) : [];
	} catch {
		archived = [];
	}
	return archived;
}

/**
 * Full sports events from Internet Archive's Sports Videos collection (scripts/build-archive-sports.mjs):
 * single-file MP4 matches, fights and races that play through Catalog's relay. Small enough to read
 * with the other archives; each row carries its archive item and chosen file.
 */
let sportsArchive: Replay[] | null = null;
function archiveSportsReplays(): Replay[] {
	if (sportsArchive) return sportsArchive;
	try {
		const dir = process.env.CATALOG_DATA ?? join(process.cwd(), 'data');
		const rows = JSON.parse(readFileSync(join(dir, 'archive-sports.json'), 'utf8')) as Replay[];
		sportsArchive = Array.isArray(rows)
			? rows.filter((r) => r && typeof r.id === 'string' && r.page && r.title && r.archive?.id && Array.isArray(r.archive.files) && r.archive.files.length > 0)
			: [];
	} catch {
		sportsArchive = [];
	}
	return sportsArchive;
}

/** The local archives (team pages' older games and the Internet Archive sports rows). */
function localArchive(): Replay[] {
	return [...archivedReplays(), ...archiveSportsReplays()];
}

/** The recent games and the team/Internet Archive archives together, newest first, each game once. */
function withArchive(recent: Replay[]): Replay[] {
	const archive = localArchive();
	if (!archive.length) return recent.filter((r) => !r.archive);
	// Archive rows always come from the current local data (a cached older list must not keep removed rows).
	const fresh = recent.filter((r) => !r.archive);
	const seen = new Set(fresh.map((r) => r.id));
	const all = [...fresh, ...archive.filter((r) => !seen.has(r.id))];
	return all.sort((a, b) => listedDay(b).localeCompare(listedDay(a)));
}

/**
 * The last list is kept in the library too, so the first Live TV after starting Catalog answers at
 * once instead of waiting on every site's pages (2.8 s, 2026-11-29); the new list comes behind it.
 */
const KEPT_LIST = 'live-replays-recent';
function keptList(): { at: number; replays: Replay[] } | null {
	try {
		const kept = getOrderCache(KEPT_LIST);
		const replays = kept?.value as Replay[] | undefined;
		return kept && Array.isArray(replays) && replays.length ? { at: kept.at, replays } : null;
	} catch {
		return null;
	}
}

/** The newest replays from every site (a few pages each), newest first; kept half an hour. */
export async function replayList(): Promise<Replay[]> {
	if (!listed) {
		const kept = keptList();
		if (kept) {
			listed = { at: kept.at, replays: withArchive(kept.replays) };
			for (const r of listed.replays) known.set(r.id, r);
		}
	}
	if (listed && Date.now() - listed.at < KEEP) return listed.replays;
	// An older list is answered at once (Replays took 1–2 s to open); the new one comes behind it.
	if (listed) {
		refreshing ??= fetchReplays().catch(() => listed!.replays).finally(() => (refreshing = null));
		return listed.replays;
	}
	// Nothing kept yet and the sites slow: answer with the local archives at once (the official
	// channels' games join it in replayFeed), while the sites' recent pages finish behind and are
	// kept for the next look. A fast answer from the sites wins the race.
	const work = (refreshing ??= fetchReplays().catch(() => localArchive()).finally(() => (refreshing = null)));
	let timer: ReturnType<typeof setTimeout> | undefined;
	const quick = new Promise<Replay[]>((done) => {
		timer = setTimeout(() => done(localArchive()), 2500).unref?.();
	});
	try {
		return await Promise.race([work, quick]);
	} finally {
		clearTimeout(timer);
	}
}

let refreshing: Promise<Replay[]> | null = null;
async function fetchReplays(): Promise<Replay[]> {
	const found: Replay[] = [];
	const list = (url: string) => pageAt(url).catch(() => '');
	const lists = await Promise.all([
		...SITES.flatMap((site) => site.pages.map((path) => list(site.origin + path).then((html) => ({ site, html })))),
		...SOCCER_PAGES.map((path) => list(SOCCER + path).then((html) => ({ site: null, html })))
	]);
	for (const { site, html } of lists) {
		if (site) {
			for (const m of html.matchAll(/<div class="short_item[\s\S]*?<img src="([^"]+)"[\s\S]*?<h3><a href="([^"]+)">([^<]+)<\/a><\/h3>[\s\S]*?short_cat">\s*<a href="[^"]+">([^<]+)<\/a>/g)) {
				const page = new URL(m[2], site.origin).href;
				const title = nameIn(m[3]);
				// ("NBA 2026-27 Full Game Replays" → "NBA".)
				const league = nameIn(m[4]).replace(/\s+\d{4}\b.*$/, '');
				found.push({ id: idOf(page), sport: site.sport, league, title: tidyTitle(title), date: dateIn(title), poster: new URL(m[1], site.origin).href, page });
			}
		} else {
			for (const m of html.matchAll(/<a href="(\/[^"]+-\d+\.html)"\s+title="([^"]+)"\s*>[\s\S]*?<img[^>]*src="([^"]+)"[\s\S]*?<span class="code[^"]*">([^<]*)<\/span>/g)) {
				const page = SOCCER + m[1];
				found.push({ id: idOf(page), sport: 'soccer', league: nameIn(m[4]), title: nameIn(m[2]), date: '', poster: new URL(m[3], SOCCER).href, page });
			}
		}
	}
	const seen = new Set<string>();
	const replays = found.filter((r) => !seen.has(r.id) && seen.add(r.id));
	// Soccer's page doesn't say when a match was: known from before, or from ESPN (soccerDays.ts).
	const soccer = replays.filter((r) => r.sport === 'soccer');
	for (const r of soccer) r.date = known.get(r.id)?.date ?? '';
	await findSoccerDays(soccer);
	// One ESPN doesn't have (a Super Cup) has its place after the match the site added just before it.
	const added = (r: Replay) => Number(/-(\d+)\.html$/.exec(r.page)?.[1] ?? 0);
	let last = '';
	for (const r of soccer.toSorted((a, b) => added(a) - added(b))) {
		if (r.date) last = r.date;
		else r.about = last;
	}
	// (The team archive includes games older than any recent page; newest first together.)
	const all = withArchive(replays).sort((a, b) => listedDay(b).localeCompare(listedDay(a)));
	const knownNow = new Set(all.map((r) => r.id));
	for (const key of [...known.keys()]) if (key.startsWith('archive:') && !knownNow.has(key)) known.delete(key);
	for (const r of all) known.set(r.id, r);
	if (all.length) {
		listed = { at: Date.now(), replays: all };
		try {
			// Keep only the sites' rows: local archives are added fresh on every read.
			saveOrderCache(KEPT_LIST, replays.filter((r) => !r.archive), listed.at);
		} catch {}
	}
	return all.length ? all : (listed?.replays ?? localArchive());
}

export async function replayById(id: string): Promise<Replay | null> {
	// A local archive row answers at once, without waiting on the live replay sites.
	const local = archiveSportsReplays().find((r) => r.id === id) ?? archivedReplays().find((r) => r.id === id);
	if (local) return local;
	// A rebuilt archive may have removed an old row: never serve it from the stale in-memory list.
	if (id.startsWith('archive:')) return null;
	if (!known.has(id)) await replayList();
	return known.get(id) ?? null;
}

export type ReplayVersion = { label: string; kind: 'ok' | 'dm' | 'soccer' | 'link' | 'archive'; ref: string; seconds?: number };

/** A replay's versions, from its page: the servers ("Server #1 (OK)") or SoccerFull's ("Full Match in En"). Throws when the site doesn't answer. */
export async function replayVersions(replay: Replay): Promise<ReplayVersion[]> {
	if (replay.archive?.files?.length) {
		return replay.archive.files.map((file) => ({
			label: file.label || 'Full game',
			kind: 'archive' as const,
			ref: file.name,
			...(file.seconds && file.seconds > 0 ? { seconds: file.seconds } : {})
		}));
	}
	const html = await pageAt(replay.page);
	if (replay.sport === 'soccer') {
		const versions = [...html.matchAll(/href="[^"]*\?sid=(\d+)" class="video-server[^"]*">([^<]+)</g)].map((m) => ({ label: nameIn(m[2]), kind: 'soccer' as const, ref: m[1] }));
		if (versions.length) return versions;
		const only = /\/play\/(\d+)/.exec(html)?.[1];
		return only ? [{ label: 'Full Match', kind: 'soccer', ref: only }] : [];
	}
	const body = html.slice(html.indexOf('fullstory'), html.indexOf('Disclaimer') > 0 ? html.indexOf('Disclaimer') : undefined);
	const versions: ReplayVersion[] = [];
	// Each button, with the words before it ("Server #2 (DM)", or a game's name on a week's page).
	for (const m of body.matchAll(/class="su-button[^"]*" href="(https?:\/\/[^"]+)"|href="(https?:\/\/[^"]+)"[^>]*class="su-button/g)) {
		const link = m[1] ?? m[2];
		// (The words up to this link's own tag, without tags, dashes or the site's separators.)
		const raw = body.slice(Math.max(0, (m.index ?? 0) - 400), m.index);
		const before = decodeText(
			raw
				.slice(0, raw.lastIndexOf('<a') >= 0 ? raw.lastIndexOf('<a') : undefined)
				.replace(/^[^<]*>/, '')
				.replace(/<[^>]+>/g, ' ')
		)
			.replace(/-{3,}|\bWatch\b/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
		const label = /(Server\s*#?\s*\d+[^<|]{0,12})$/i.exec(before)?.[1]?.trim() || before.slice(-60).replace(/^\S*\s/, '').trim() || `Server ${versions.length + 1}`;
		versions.push({ label, kind: 'link', ref: link });
	}
	// A player right in the page, now and then.
	for (const m of body.matchAll(/ok\.ru\/videoembed\/(\d+)/g)) versions.push({ label: `Server ${versions.length + 1}`, kind: 'ok', ref: m[1] });
	return versions;
}

type Stream = { url: string; at: number };
const streams = new Map<string, Stream>();
/** What a relay address's own source already told us: its length and whether its playlist answered. */
const streamInfo = new Map<string, { seconds?: number; verified?: boolean }>();
const STREAM_KEEP = 20 * 60 * 1000;
export const replayStreamInfo = (url: string) => streamInfo.get(url) ?? null;
function rememberStreamInfo(url: string, info: { seconds?: number; verified?: boolean }): void {
	streamInfo.set(url, info);
	if (streamInfo.size > 500) streamInfo.delete(streamInfo.keys().next().value!);
}

async function okText(url: string, headers: Record<string, string>, ms: number, stop?: AbortSignal): Promise<string> {
	const control = new AbortController();
	const timer = setTimeout(() => control.abort(), ms);
	const abort = () => control.abort();
	if (stop?.aborted) abort();
	else stop?.addEventListener('abort', abort, { once: true });
	try {
		const answer = await fetch(url, { headers, signal: control.signal });
		return answer.ok ? await answer.text() : '';
	} catch {
		return '';
	} finally {
		clearTimeout(timer);
		stop?.removeEventListener('abort', abort);
	}
}

type OkEmbed = { url: string; failovers: unknown; seconds?: number };

/** One ok.ru player page's metadata: its manifest, the failover hosts it names, and its length. */
async function okEmbed(ref: string): Promise<OkEmbed | null> {
	try {
		const answer = await fetch(`https://ok.ru/videoembed/${encodeURIComponent(ref)}`, {
			headers: { 'User-Agent': UA },
			signal: AbortSignal.timeout(2500)
		});
		if (!answer.ok) return null;
		const options = /data-options="([^"]+)"/.exec(await answer.text())?.[1];
		if (!options) return null;
		const parsed = JSON.parse(decodeText(options));
		let meta = parsed.flashvars?.metadata;
		if (typeof meta === 'string') meta = JSON.parse(meta);
		const url = typeof meta?.hlsManifestUrl === 'string' ? meta.hlsManifestUrl : '';
		if (!url) return null;
		const seconds = Number(meta?.movie?.duration ?? meta?.duration);
		return { url, failovers: meta?.failoverHosts, ...(Number.isFinite(seconds) && seconds > 0 ? { seconds } : {}) };
	} catch {
		return null;
	}
}

/** ok.ru's own HTTPS CDN hosts (and no others): metadata from the player must not make the server fetch anything else. */
function okCdnUrl(value: unknown): URL | null {
	if (typeof value !== 'string' || !value) return null;
	try {
		const url = new URL(value);
		if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
		const host = url.hostname.toLowerCase();
		if (!/(?:^|\.)(?:okcdn\.ru|ok\.ru|mycdn\.(?:me|net|ru)|vkuser\.(?:net|me|ru)|vkcdn\.ru)$/.test(host)) return null;
		return url;
	} catch {
		return null;
	}
}

async function okUrlWorks(url: string, headers: Record<string, string>, stop: AbortSignal): Promise<boolean> {
	const master = await okText(url, headers, 1200, stop);
	if (!/^\s*#EXTM3U/.test(master)) return false;
	let media = master;
	if (master.includes('#EXT-X-STREAM-INF')) {
		const variant = master.split('\n').map((line) => line.trim()).find((line) => line && !line.startsWith('#'));
		if (!variant) return false;
		if (!okCdnUrl(new URL(variant, url).href)) return false;
		media = await okText(new URL(variant, url).href, headers, 900, stop);
	}
	return /^\s*#EXTM3U/.test(media) && /#EXTINF:/.test(media);
}

/**
 * ok.ru's player answer names a primary CDN host and a failover host, but the failover it names
 * varies from answer to answer and only some shards answer from here (a dead shard hangs; another
 * carries the full game while the primary carries the condensed one). Ask several player answers
 * at once, try every host they name together, and take the first one whose master and quality
 * playlists really list pieces. The length came with the player answer (no playlist waits needed).
 */
async function bestOkPlaylist(ref: string, headers: Record<string, string>): Promise<{ url: string; ok: boolean; seconds?: number }> {
	let seconds: number | undefined;
	let fallback = '';
	for (let round = 0; round < 3; round++) {
		// Six player answers at once: a dead failover shard is picked by chance, so asking several
		// finds a working one in the first go most of the time without waiting on its dead shard.
		const embeds = (await Promise.all(Array.from({ length: 6 }, () => okEmbed(ref)))).filter((one): one is OkEmbed => Boolean(one));
		if (!embeds.length) continue;
		seconds ??= embeds.find((one) => one.seconds)?.seconds;
		const urls: string[] = [];
		for (const embed of embeds) {
			const original = okCdnUrl(embed.url);
			if (!original) continue;
			fallback ||= original.href;
			if (!urls.includes(original.href)) urls.push(original.href);
			for (const host of Array.isArray(embed.failovers) ? embed.failovers : []) {
				if (typeof host !== 'string' || !/^[a-z0-9.-]+$/i.test(host)) continue;
				try {
					const alternate = new URL(original.href);
					alternate.host = host;
					const valid = okCdnUrl(alternate.href);
					if (valid && !urls.includes(valid.href)) urls.push(valid.href);
				} catch {}
			}
		}
		if (!urls.length) continue;
		const stops = urls.map(() => new AbortController());
		try {
			const winner = await Promise.any(urls.map(async (url, i) => {
				if (!(await okUrlWorks(url, headers, stops[i].signal))) throw new Error();
				return url;
			}));
			for (const stop of stops) stop.abort();
			return { url: winner, ok: true, ...(seconds ? { seconds } : {}) };
		} catch {
			// Every host this round named was dead: ask the player again for another failover host.
		}
	}
	return { url: fallback, ok: false, ...(seconds ? { seconds } : {}) };
}

/**
 * A playable address for a replay's version, through Catalog's relay; null if it can't be played
 * (taken down, still being made). Kept 20 minutes, unless a new one is asked for (`fresh`). Throws when its site
 * doesn't answer.
 */
export async function replayStream(replay: Replay, version: ReplayVersion, fresh = false): Promise<string | null> {
	const key = `${replay.id}|${version.ref}`;
	const kept = streams.get(key);
	if (kept && !fresh && Date.now() - kept.at < STREAM_KEEP) return kept.url;
	if (version.kind === 'archive') {
		const id = replay.archive?.id;
		// Only a traversal segment is refused: an ellipsis inside a file's own name ("Full match..mp4")
		// is a perfectly good Archive file.
		const parts = version.ref ? version.ref.split('/') : [];
		if (!id || id === '.' || id === '..' || /[\\/]/.test(id) || !version.ref || parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\'))) return null;
		if (!replay.archive?.files?.some((file) => file.name === version.ref)) return null;
		const path = parts.map(encodeURIComponent).join('/');
		const direct = `https://archive.org/download/${encodeURIComponent(id)}/${path}`;
		trustVideoHost(direct, 'archive');
		// A playlist (Formula Replays' race uploads are one .m3u8 of TS pieces) goes through the
		// relay's playlist handling so its pieces are pointed back here; a plain MP4 is handed over
		// as it is (range requests and all).
		const isPlaylist = /\.m3u8$/i.test(version.ref);
		const url = `/api/watch/relay?u=${encodeURIComponent(direct)}${isPlaylist ? '' : '&direct=1'}`;
		// A direct Archive file is playable as it is (and its length, when known, avoids reading
		// the whole MP4 as a playlist if a row lacks seconds).
		rememberStreamInfo(url, {
			...(version.seconds && version.seconds > 0 ? { seconds: version.seconds } : {}),
			...(!isPlaylist ? { verified: true } : {})
		});
		streams.set(key, { url, at: Date.now() });
		return url;
	}
	let kind = version.kind;
	let ref = version.ref;
	if (kind === 'link') {
		// The advert page holds the real player.
		const landing = await pageAt(ref, new URL(replay.page).origin + '/');
		const ok = /ok\.ru\/videoembed\/(\d+)/.exec(landing)?.[1];
		const dm = /dailymotion\.com\/(?:embed\/video\/|player\.html\?video=|video\/)([a-z0-9]+)/i.exec(landing)?.[1];
		if (ok) [kind, ref] = ['ok', ok];
		else if (dm) [kind, ref] = ['dm', dm];
		else return null;
	}
	let playlist: string | null = null;
	let referer = '';
	let details: { seconds?: number; verified?: boolean } = {};
	if (kind === 'ok') {
		const chosen = await bestOkPlaylist(ref, { 'User-Agent': UA, Referer: 'https://ok.ru/' });
		if (!chosen.url) return null;
		playlist = chosen.url;
		details = { ...(chosen.seconds ? { seconds: chosen.seconds } : {}), verified: chosen.ok };
		referer = 'https://ok.ru/';
	} else if (kind === 'dm') {
		const meta = JSON.parse((await pageAt(`https://www.dailymotion.com/player/metadata/video/${ref}`)) || 'null');
		playlist = meta?.qualities?.auto?.[0]?.url ?? null;
		const seconds = Number(meta?.duration);
		if (Number.isFinite(seconds) && seconds > 0) details = { seconds };
		referer = 'https://www.dailymotion.com/';
	} else if (kind === 'soccer') {
		playlist = `${SOCCER}/hls/${ref}.m3u8`;
		referer = `${SOCCER}/play/${ref}`;
	}
	if (!playlist) return null;
	trustLiveHost(playlist, { 'User-Agent': UA, Referer: referer });
	const url = `/api/watch/relay?u=${encodeURIComponent(playlist)}`;
	rememberStreamInfo(url, details);
	streams.set(key, { url, at: Date.now() });
	return url;
}
