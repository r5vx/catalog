/**
 * Live TV from DaddyLive: its 24/7 channels (about 900: ABC, ESPN, TNT, Sky Sports, beIN…), and
 * the games on them. Picked from the owner's list (2026-10-24) because its channels are listed in
 * plain markup by number, and every channel plays the same way.
 *
 * - The list: `/24-7-channels.php`, each channel a card (`/watch.php?id=51`, "ABC USA"). The
 *   schedule is its home page. Its address moves, so redirects are followed.
 * - A channel's stream: its page `/stream/stream-<n>.php` holds the real player, which works out
 *   the playlist address in scrambled script, and only inside that page. The desktop app opens
 *   the page out of sight and notes the playlist it asks for (electron/liveCapture.cjs), with the
 *   headers it was asked with (Referer/Origin of the player's site). Its token lasts about two
 *   minutes, so it's asked for again 40 s before it runs out.
 * - The pieces are pictures on TikTok's servers in disguise; they go through the relay
 *   (`live` kind), so phones and TVs play them as well.
 */
import { createHash } from 'node:crypto';
import { atMost } from '../atMost';
import { electronFetch, electronLiveCapture } from '../electron-fetch';
import { kept } from '../kept';
import { countryOf } from '../liveCountries';
import { KeptSchedule, LiveLinks, UA, askSite, capturedLink, why, type AlwaysOn, type LiveLink, type LiveSite } from '../liveSite';
import { decodeText } from '../pageText';
import { sportOf, type LiveGame, type Sport } from '$lib/live';

const MIRRORS = ['https://thedaddy.li', 'https://thedaddy.pk', 'https://dlive.sx'];
/** Where the site is now (it moves), learned from its redirects. */
let site = MIRRORS[0];

/**
 * One of the site's pages (its home page, the channel list). Asked plainly first; when that's
 * refused or can't connect, through the desktop app's browser, which goes out its own way
 * (Chromium's network, its DNS and proxy settings). Throws why it couldn't be had.
 */
async function sitePage(path: string): Promise<string> {
	let problem = '';
	for (const host of [site, ...MIRRORS.filter((mirror) => mirror !== site)]) {
		try {
			const resp = await askSite(`${host}${path}`, { timeout: host === site ? 15_000 : 8000 });
			const html = await resp.text();
			site = new URL(resp.url).origin;
			return html;
		} catch (e) {
			problem = `${host}: ${why(e)}`;
		}
	}
	const viaApp = await electronFetch(`${site}${path}`, { headers: { 'User-Agent': UA } }).catch(() => null);
	if (viaApp?.body && viaApp.status >= 200 && viaApp.status < 300) return viaApp.body;
	throw new Error(`${path}: ${problem}; the app's browser: ${viaApp?.error || `HTTP ${viaApp?.status ?? 0}`}`);
}

// --- The channels ---

const SPORTS_CHANNEL = /\b(sports?|espn|nba|nfl|nhl|mlb|mls|ufc|wwe|nfl|bein|dazn|tnt sports|sky sports|bt sport|eurosport|tennis|golf|f1|formula|racing|motor|cricket|rugby|fight|boxing|arena|premier|la ?liga|serie a|bundesliga|ligue|sportsnet|tsn|supersport|fox soccer|soccer|football|nbc sports|cbs sports|big ten|sec network|acc network|pac-12|willow|astro|canal\+ sport|movistar|ziggo|setanta|abu dhabi sports|ssc|alkass|nfl network|redzone|nba tv|mlb network|nhl network|tyc|claro sports|directv sports|tudn|espn deportes)\b/i;

type Listed = { id: number; name: string; /** Its name says sport, of whatever kind. */ sporty: boolean };
const ADULT_CHANNEL = /^\s*18\s*\+/i;
/** The list as last seen, for what can't wait for it. */
let listed: Listed[] = [];
/** The very first list is still on its way. */
let listing = false;
let listTrouble = '';
let listTriedAt = 0;

/** The 24/7 channels, sports ones first, then A–Z. Kept for 12 hours; an older list is answered at once and renewed behind. */
async function channelList(): Promise<void> {
	if (listing) return;
	// A failed list is not retried by every guide poll: wait a minute, then try again.
	if (!listed.length && Date.now() - listTriedAt < 60_000) return;
	listing = !listed.length;
	listTriedAt = Date.now();
	try {
		const fresh = await kept('live-channels', 12, readChannels, (list) => list.length > 0, { behind: 24 * 365 });
		listed = (fresh ?? listed).filter((channel) => !ADULT_CHANNEL.test(channel.name));
	} catch (e) {
		listTrouble = `channels: ${why(e)}`;
	} finally {
		listing = false;
	}
}

async function readChannels(): Promise<Listed[]> {
	try {
		const channels = new Map<number, Listed>();
		for (const [, number, title] of (await sitePage('/24-7-channels.php')).matchAll(/href="\/watch\.php\?id=(\d+)"[\s\S]{0,300}?card__title">([^<]+)</g)) {
			// (Two of the page's names have a broken letter.)
			const name = tidy(title).replace('Espa単ol', 'Español').replace('Galavisi贸n', 'Galavisión');
			if (ADULT_CHANNEL.test(name)) continue;
			if (!channels.has(Number(number))) channels.set(Number(number), { id: Number(number), name, sporty: SPORTS_CHANNEL.test(name) });
		}
		if (!channels.size) throw new Error('no channels in the page');
		listTrouble = '';
		return [...channels.values()].sort((a, b) => Number(b.sporty) - Number(a.sporty) || a.name.localeCompare(b.name));
	} catch (e) {
		listTrouble = `channels: ${why(e)}`;
		return [];
	}
}

// --- The schedule ---

const DAY = 24 * 60 * 60 * 1000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const AMERICAN = /mlb|nba|wnba|nhl|nfl|ncaa|college|\bmls\b|major league|nwsl|\busl\b|\baew\b|\bwwe\b|\bufc\b|\bcfl\b|liga mx/i;

/** It's the main site: with none of its games left to show, its answer is worth more of a wait than the others'. */
const schedule = new KeptSchedule('live-schedule', async () => {
	const games = readSchedule(await sitePage('/'));
	if (!games.length) throw new Error('no schedule in the page');
	return { games };
}, 8000);

/**
 * The page says its times are UK time, but its own script treats them as GMT and adds the
 * viewer's offset, and they line up with GMT (an ESPN noon game is 16:00 in October, when the UK
 * is an hour ahead), so they're read as GMT.
 */
function readSchedule(html: string): LiveGame[] {
	const byId = new Map<string, LiveGame>();
	const from = html.indexOf('id="schedule"');
	if (from < 0) return [];
	for (const day of html.slice(from).split('<div class="schedule__dayTitle">').slice(1)) {
		// "Saturday 24th Oct 2026 - Schedule Time UK GMT"; an old day left on the page is skipped.
		const date = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\s+(\d{4})/i.exec(day.slice(0, 120));
		if (!date) continue;
		const midnight = Date.UTC(Number(date[3]), MONTHS.indexOf(date[2].toLowerCase()), Number(date[1]));
		if (!(Math.abs(midnight - Date.now()) < 3 * DAY)) continue;
		for (const part of day.split('<div class="schedule__catHeader').slice(1)) {
			const category = tidy(/card__meta">([^<]+)</.exec(part)?.[1] ?? '');
			// A day's list runs on past midnight (GMT): within a league the games go roughly by time,
			// so one hours earlier than the latest so far is the next day. So is an American
			// league's first game in the small hours (8 PM Eastern is midnight GMT).
			const american = AMERICAN.test(category);
			let latest = -1;
			let later = 0;
			for (const chunk of part.split(/(?=data-time=")/).slice(1)) {
				const event = /^data-time="(\d{1,2}):(\d{2})"[\s\S]*?schedule__eventTitle">([^<]*)<[\s\S]*?schedule__channels">([\s\S]*?)<\/div>/.exec(chunk);
				if (!event) continue;
				const minutes = Number(event[1]) * 60 + Number(event[2]);
				if (latest >= 0 ? minutes < latest - 6 * 60 : american && minutes < 6 * 60) later = DAY;
				latest = Math.max(latest, minutes);
				const channels = [...event[4].matchAll(/watch\.php\?id=(\d+)"[^>]*>([^<]+)</g)]
					.map((c) => ({ id: Number(c[1]), name: tidy(c[2]).replace(/^Event (SD )?Stream$/i, 'Event stream') }))
					.filter((c, at, all) => c.id > 0 && all.findIndex((other) => other.id === c.id) === at);
				if (!channels.length) continue;
				// "Grand Prix of Malaysia (MotoGP) | Sepang, Malaysia | 1 November 2026": on that day.
				// One that runs for weeks ("31 October – 13 November 2026") has no time to show.
				const [first, ...details] = decoded(event[3]).split(' | ');
				if (details.some((d) => /\d{4}/.test(d) && /[–-]/.test(d))) continue;
				let start = midnight + later + minutes * 60_000;
				for (const detail of details) {
					const on = /^(\d{1,2}) ([a-z]{3})[a-z]* (\d{4})$/i.exec(detail.trim());
					if (on) start = Date.UTC(Number(on[3]), MONTHS.indexOf(on[2].toLowerCase()), Number(on[1])) + minutes * 60_000;
				}
				// "NBA : Charlotte Hornets vs Miami Heat": the league, then the game.
				const named = tidy(first);
				const split = named.indexOf(' : ');
				const league = split > 0 ? named.slice(0, split).trim() : category;
				const title = split > 0 ? named.slice(split + 3).trim() : named;
				if (!title) continue;
				const general = /^(ppv|upcoming|all )/i.test(category);
				// The schedule's "TV Shows 📺" (Jeopardy!, Family Feud, late-night shows), and a show
				// marked 📺 elsewhere ("📺🇺🇸 Saturday Night Live" under Upcoming Events), are shows, not
				// games — even "🏈 Monday Night Countdown", a show about football.
				const show = /^tv shows?\b/i.test(category) || /📺/u.test(first);
				const sport: Sport = show ? 'tv' : ((general ? null : sportOf(category)) ?? sportOf(`${first} ${category}`) ?? 'other');
				const id = createHash('sha1').update(`${start}|${title.toLowerCase()}`).digest('hex').slice(0, 12);
				const known = byId.get(id);
				if (known) {
					for (const channel of channels) if (!known.channels.some((c) => c.id === channel.id)) known.channels.push(channel);
				} else byId.set(id, { id, sport, league: show || (general && split < 0) ? '' : league, title, start, channels });
			}
		}
	}
	// Two channels of one name for a game ("Apple TV", "Apple TV"): "Apple TV 2" for the second.
	for (const { channels } of byId.values()) {
		const seen = new Map<string, number>();
		for (const channel of channels) {
			const count = (seen.get(channel.name) ?? 0) + 1;
			seen.set(channel.name, count);
			if (count > 1) channel.name = `${channel.name} ${count}`;
		}
	}
	return [...byId.values()];
}

/** (The page has "&amp;#039;" for an apostrophe.) */
const decoded = (text: string) => decodeText(decodeText(text));

/** Without flags (Windows shows them as letters), sport pictures, or doubled spaces. */
const tidy = (text: string) =>
	decoded(text)
		.replace(/[\u{1F1E6}-\u{1F1FF}\u{E0000}-\u{E007F}]/gu, '')
		.replace(/[\p{Extended_Pictographic}️‍]/gu, '')
		.replace(/\s+/g, ' ')
		.trim();

// --- A channel's playlist ---

/**
 * The channel's page comes from one of several player servers (the site's "Player 1, 2…"
 * buttons); when one doesn't play the channel, the next is used for it from then on.
 */
const PLAYERS = ['stream', 'cast', 'player', 'watch', 'plus', 'casting', 'hub'];
const playerFor = new Map<number, number>();

const links = new LiveLinks(async (id, last) => {
	const renewed = last?.tokenAt && (await sealedLink(last.url, last.headers, last.tokenAt));
	if (renewed) return renewed;
	const at = playerFor.get(id) ?? 0;
	const fromPlayer = (player: number) =>
		electronLiveCapture(`${site}/${PLAYERS[player % PLAYERS.length]}/stream-${id}.php`, `${site}/watch.php?id=${id}`, undefined, 6000).then(playable);
	// The next player server joins after 2.5 s, or as soon as this one fails: a channel that moved
	// starts quickly, while a working server still answers alone.
	const first = fromPlayer(at).catch(() => null);
	const second = Promise.race([first.then((found) => !found), sleep(2500, true)]).then((wanted) => (wanted ? fromPlayer(at + 1) : null));
	// The site's rebuilt page plays some of the 24/7 channels, by name, in 5 to 7 s when it works.
	// It limits how often it's asked and sometimes plays adverts: a last chance, not launched while the
	// old player servers are answering.
	const name = listed.find((channel) => channel.id === id)?.name;
	if (!listed.length) void channelList().catch(() => {});
	let anyFound!: (value: boolean) => void;
	const foundOne = new Promise<boolean>((resolve) => { anyFound = resolve; });
	let waiting = 2;
	const settled = (found: LiveLink | null) => { if (found) anyFound(true); else if (--waiting === 0) anyFound(false); };
	first.then(settled, () => settled(null));
	second.then(settled, () => settled(null));
	const rebuilt = name ? (async () => {
		const early = await Promise.race([foundOne, sleep(3500, 'wait' as const)]);
		if (early === true) return null;
		if (early === 'wait' && await Promise.race([foundOne, sleep(0, false)])) return null;
		return Promise.race([electronLiveCapture('https://daddylive.day/channel', 'https://daddylive.day/', name).then(playable), sleep(10_000, null)]);
	})() : null;
	return firstFound([first, second, rebuilt]);
});

const sleep = <T>(ms: number, then: T) => new Promise<T>((done) => setTimeout(done, ms, then).unref?.());

/** The first of these to find something; null when none does. */
const firstFound = <T>(looks: (Promise<T | null> | null)[]) =>
	new Promise<T | null>((resolve) => {
		let left = looks.length;
		for (const look of looks) {
			Promise.resolve(look).catch(() => null).then((found) => {
				if (found || --left === 0) resolve(found);
			});
		}
	});

/** What a player's page asked for, as a link; null when Catalog couldn't play it. */
async function playable(found: { url: string; headers: Record<string, string> } | null): Promise<LiveLink | null> {
	if (!found?.url) return null;
	const link = capturedLink(found);
	const sealed = await sealedLink(link.url, link.headers);
	if (sealed) return sealed;
	const path = URL.canParse(link.url) ? new URL(link.url).pathname : '';
	if (/\.mp4$/i.test(path)) return { ...link, direct: true };
	if (!/\.m3u8$|^\/api\/proxy\/playlist\/?$/i.test(path)) return null;
	// Some of the old player servers answer "forbidden" to anything but their own page: no link
	// then, so the next one is tried, rather than one whose every piece would fail.
	const text = await askSite(link.url, { headers: link.headers, timeout: 6000 }).then((resp) => resp.text()).catch(() => '');
	if (!text.includes('#EXTM3U')) return null;
	const firstPiece = text.split('\n').map((line) => line.trim()).find((line) => line && !line.startsWith('#'));
	// A sealed playlist's encrypted lines look like long base64 with no path punctuation; without the
	// key they cannot be relayed, so treat the link as unplayable and try the next player.
	if (!link.key && firstPiece && firstPiece.length >= 24 && !/[\/.:?#&=]/.test(firstPiece)) return null;
	return link;
}

/**
 * The playlist at `url` with a token, and the key to its lines (2026-11-08: its piece addresses
 * came encrypted, so every piece asked for was "404 page not found" and a live game loaded
 * forever). The player gets both from `/api/playlist-token?slug=<name>` beside the playlist
 * ("premium52" for `/premium52/index.m3u8`), asked here directly, without a hidden page. Null
 * when that server has no such address (its playlist isn't sealed) or didn't answer.
 */
async function sealedLink(url: string, headers: Record<string, string>, tokenAt?: string): Promise<LiveLink | null> {
	try {
		const playlist = new URL(url);
		const slug = /^\/([^/]+)\/[^/]+\.m3u8$/.exec(playlist.pathname)?.[1];
		if (!tokenAt && !slug) return null;
		const address = tokenAt ?? `${playlist.origin}/api/playlist-token?slug=${encodeURIComponent(slug!)}`;
		const answer = (await (await askSite(address, { headers, timeout: 8000 })).json()) as { k?: unknown; token?: unknown; ttl?: unknown };
		if (typeof answer?.k !== 'string' || typeof answer.token !== 'string') return null;
		playlist.search = '';
		playlist.searchParams.set('t', answer.token);
		return { url: playlist.href, headers, until: Date.now() + (Number(answer.ttl) > 0 ? Number(answer.ttl) * 1000 : 120_000), key: answer.k, tokenAt: address };
	} catch {
		return null;
	}
}

const fromBase64Url = (text: string) => Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/**
 * A sealed playlist opened: each line that isn't a "#" line is a piece's address, AES-CTR
 * encrypted with `key`, the counter being the piece's sequence number (as the site's player
 * does it, in daddy.min.js's openPlaylist). Lines already plain are left as they are.
 */
export async function openSealedPlaylist(text: string, key: string): Promise<string> {
	const opened = await crypto.subtle.importKey('raw', fromBase64Url(key), 'AES-CTR', false, ['decrypt']);
	const out: string[] = [];
	let sequence = 0;
	for (const raw of text.split('\n')) {
		const line = raw.trim();
		if (!line) continue;
		if (line.startsWith('#')) {
			const found = /^#EXT-X-MEDIA-SEQUENCE:\s*(\d+)/.exec(line);
			if (found) sequence = Number(found[1]);
			out.push(line);
			continue;
		}
		if (/[/.:]/.test(line)) {
			out.push(line);
			sequence++;
			continue;
		}
		const counter = new Uint8Array(16);
		const view = new DataView(counter.buffer);
		view.setUint32(8, Math.floor(sequence / 2 ** 32));
		view.setUint32(12, sequence >>> 0);
		const plain = await crypto.subtle.decrypt({ name: 'AES-CTR', counter, length: 64 }, opened, fromBase64Url(line));
		out.push(new TextDecoder().decode(plain));
		sequence++;
	}
	return out.join('\n') + '\n';
}

export const daddyLive: LiveSite = {
	name: 'DaddyLive',
	has: (id) => id > 0 && id < 100_000,
	games: (wait) => schedule.games(wait),
	waiting: () => listing || schedule.waiting(),
	async channels(): Promise<AlwaysOn[]> {
		await atMost(8000, channelList());
		return listed.map(({ id, name, sporty }) => ({ id, name, sport: sportOf(name) ?? (sporty ? 'other' : undefined), country: countryOf(name) }));
	},
	lists: (id) => !listed.length || listed.some((channel) => channel.id === id) || schedule.lists(id),
	link: (id, fresh) => links.get(id, fresh),
	trouble(id) {
		playerFor.set(id, ((playerFor.get(id) ?? 0) + 1) % PLAYERS.length);
		links.forget(id);
	},
	server: (id) => PLAYERS[playerFor.get(id) ?? 0],
	state() {
		const { trouble, ...rest } = schedule.state();
		return { site, trouble: [trouble, listTrouble].filter(Boolean).join('; '), channels: listed.length, ...rest };
	}
};
