/**
 * What the player gets for one of the sites' replays (/api/live/replay): its versions that play, named for what
 * they are, and the address of one. Every version is tried at once, and the answer kept 20
 * minutes. A replay none of whose versions play yet is left out of Live TV's lists for an hour
 * (`notReady`): the owner opened Bengals–Ravens hours after it ended and was told it couldn't
 * be played yet, among versions called "Server #1 OK", "Server #3 FM", "Game" and "OK" (2026-10-25).
 * The newest replays are tried ahead, a few at a time, so most never show before they play.
 */
import { shortDate } from '../dates';
import { videoFromShare } from '../youtubeDevice';
import { getWatchProgress, recentReplays, watchedReplay } from './db/queries';
import { replayById, replayList, replayStream, replayStreamInfo, replayVersions, type Replay } from './sources/replays';
import { liveHeadersFor } from './relayHosts';
import { electronFetch } from './electron-fetch';

/**
 * The official channels' replays: over 124,000, a 28 MB list, read only when Replays or one of them is
 * asked for. Read together with Live TV's first page, it held that up by about a second (2026-11-29).
 */
export const channelReplays = () => import('./sources/publisherReplays');

let warmed = false;
/**
 * Read a moment after Live TV opens, so Replays opens at once: making the channel list takes the
 * server half a second, and the sites' recent games can take a few seconds on the first ask.
 * Both are started here, not when the Replays tab is clicked. (Not at server startup: building
 * the channel list then held up the first page's answer for a moment.)
 */
export function warmChannelReplays(): void {
	if (warmed) return;
	warmed = true;
	setTimeout(() => {
		channelReplays()
			.then((list) => {
				list.channelReplayFeed();
				return replayList();
			})
			.catch(() => (warmed = false));
	}, 300).unref?.();
}

/**
 * A replay by its id: one of the sites', or an official channel's ("channel:<video>"). One watched here is still
 * found when it has left their lists: a game left halfway couldn't be gone on with a week later.
 */
export async function findReplay(id: string): Promise<Replay | null> {
	const video = videoFromShare(id);
	return (video ? (await channelReplays()).channelReplay(video) : await replayById(id)) ?? watchedReplay(id);
}

/**
 * The name a replay goes by here, which its place is kept under: its title. Two games can have the same one (the same
 * teams twice in a season, "NCAA College Basketball"), and the second then started where the first was left: the one
 * watched first keeps it, the next has its day or its upload's whole name.
 */
export function replayName(replay: Replay): string {
	const watched = recentReplays();
	const own = watched.find((r) => r.id === replay.id);
	if (own) return own.title;
	// (A place from before this was kept has no id: it's taken for this one's.)
	const place = getWatchProgress(replay.title, 'replay', 0, 0);
	const taken = watched.some((r) => r.title === replay.title) || (place?.shareKey && place.shareKey !== replay.id);
	if (!taken) return replay.title;
	if (replay.upload) return replay.upload;
	if (replay.date) return `${replay.title} (${shortDate(replay.date)})`;
	if (replay.about) return `${replay.title} (${replay.about})`;
	return `${replay.title} (${replay.id.replace(/^archive:/, '').slice(0, 12)})`;
}

/**
 * Under this many minutes, a version is a condensed game, not the whole one, by sport: the NFL's
 * condensed games run about 45 minutes (Bengals–Ravens' Dailymotion copy, 44 min, was first called
 * the full game), whole ones about three hours; the NBA's about 15, against two hours.
 */
const CONDENSED_MINUTES: Record<string, number> = { football: 100, basketball: 70, hockey: 80, baseball: 100, soccer: 75, fighting: 15, cricket: 150, motorsport: 30 };
const condensedUnder = (sport: string) => CONDENSED_MINUTES[sport] ?? 40;
const KEEP_MS = 20 * 60 * 1000;
const NOT_READY_MS = 60 * 60 * 1000;

export type ReplayAnswer = {
	/** Each version's name, '' for one that doesn't play (the player asks by position). */
	versions: string[];
	v?: number;
	url?: string;
	/** Minutes, when the version picked is a condensed game. */
	condensed?: number | null;
	error?: string;
};

const answers = new Map<string, { at: number; body: Promise<ReplayAnswer> }>();
const notReady = new Map<string, number>();
/** Replays found to have only a condensed game so far: its minutes (Live TV's cards say so). */
const condensedOnly = new Map<string, number>();

export const replayCondensedOnly = (id: string) => condensedOnly.get(id) ?? null;

/** Whether a replay is known not to play yet (left out of the lists for now). */
export const replayNotReady = (id: string) => (notReady.get(id) ?? 0) > Date.now();

/** One version's address (`asked`: which; null: the full game). `fresh`: the one given before has stopped working. */
export function replayAnswer(replay: Replay, asked: number | null, fresh = false): Promise<ReplayAnswer> {
	const key = `${replay.id}|${asked}`;
	const kept = answers.get(key);
	if (kept && !fresh && Date.now() - kept.at < KEEP_MS) return kept.body;
	const body = lookUp(replay, asked, fresh).catch((): ReplayAnswer => ({ versions: [], error: "This replay can't be found right now." }));
	answers.set(key, { at: Date.now(), body });
	// Not playable: asked afresh next time.
	void body.then((answer) => {
		if (answer.error && answers.get(key)?.body === body) answers.delete(key);
	});
	return body;
}

async function lookUp(replay: Replay, asked: number | null, fresh: boolean): Promise<ReplayAnswer> {
	const { id } = replay;
	const versions = await replayVersions(replay);
	// Every version at once: which play, how long, from where. A version whose playlist can't be
	// read (one of ok.ru's CDN hosts timing out while another answers, say) is only a fallback.
	const tried = await Promise.all(
		versions.map(async (version, at) => {
			let answered = true;
			const url = await replayStream(replay, version, fresh).catch(() => ((answered = false), null));
			let minutes: number | null = null;
			let verified = false;
			if (url) {
				if (version.seconds && version.seconds > 0) {
					// Archive replays already know their exact length from the item's metadata.
					minutes = version.seconds / 60;
					verified = true;
				} else {
					const known = replayStreamInfo(url);
					const knownSeconds = known?.seconds && known.seconds > 0 ? known.seconds / 60 : null;
					if (known?.verified) {
						// ok.ru's player metadata gave its length and a shard that really answered.
						minutes = knownSeconds;
						verified = true;
					} else {
						const checked = await inspectPlaylist(url);
						minutes = checked.minutes ?? knownSeconds;
						verified = checked.ok;
					}
				}
			}
			return { at, url, minutes, answered, verified };
		})
	);
	const seen = new Set<string>();
	const playable = tried.filter((t) => {
		if (!t.url) return false;
		// The same video under two buttons ("Server #1 OK" and "OK") is listed once.
		const video = sameVideo(t.url);
		if (seen.has(video)) return false;
		seen.add(video);
		return true;
	});
	const usable = playable.filter((t) => t.verified);
	const hasVerified = usable.length > 0;
	const names = versions.map((version, at) => {
		const t = playable.find((p) => p.at === at);
		if (!t || (hasVerified && !t.verified)) return '';
		const archive = version.kind === 'archive';
		const what = !archive && t.minutes !== null && t.minutes < condensedUnder(replay.sport) ? `Condensed, ${Math.round(t.minutes)} min` : version.label || 'Full game';
		return `${what} · ${siteOf(t.url!)}`;
	});
	if (!playable.length) {
		// (A site that didn't answer just now says nothing about the video: that hid the newest games for an hour.)
		if (!tried.every((t) => t.answered)) return { versions: names, error: "This replay can't be played right now." };
		notReady.set(id, Date.now() + NOT_READY_MS);
		return {
			versions: names,
			error: versions.length ? "This replay can't be played yet. A game only hours old is often still being prepared: try again later." : 'This replay has no video on its page.'
		};
	}
	notReady.delete(id);
	const choices = hasVerified ? usable : playable;
	const full = choices.find((t) => versions[t.at]?.kind === 'archive' || t.minutes === null || t.minutes >= condensedUnder(replay.sport));
	const pick = (asked !== null ? choices.find((t) => t.at === asked) : null) ?? full ?? choices[0];
	const condensed = versions[pick.at]?.kind !== 'archive' && pick.minutes !== null && pick.minutes < condensedUnder(replay.sport) ? Math.round(pick.minutes) : null;
	if (asked === null) {
		if (condensed !== null) condensedOnly.set(id, condensed);
		else condensedOnly.delete(id);
	}
	return { versions: names, v: pick.at, url: pick.url!, condensed };
}

/** The video a relay address is for, without what changes between asks (signatures, CDN shards). */
function sameVideo(relayUrl: string): string {
	try {
		const target = new URL(new URL(relayUrl, 'http://x').searchParams.get('u') ?? '');
		// ok.ru gives every video the same `/video.m3u8` path on a rotating `vdNNN.okcdn.ru` host:
		// its `id` query names the video, while the host and signatures change (and one shard can
		// hang while another answers). Without the id, two different server buttons looked alike.
		const id = target.searchParams.get('id') || target.searchParams.get('videoId') || target.searchParams.get('v') || '';
		return target.host.replace(/^[^.]+\./, '') + target.pathname.replace(/\/(expires|sig|srcIp|ch|ms)\/[^/]+/g, '') + (id ? `#${id}` : '');
	} catch {
		return relayUrl;
	}
}

function siteOf(relayUrl: string): string {
	const host = new URL(new URL(relayUrl, 'http://x').searchParams.get('u') ?? 'http://x').host;
	if (/vkuser|okcdn|ok\.ru|mycdn/.test(host)) return 'ok.ru';
	if (/dailymotion|dmcdn/.test(host)) return 'Dailymotion';
	if (/(^|\.)archive\.org$/i.test(host)) return 'Internet Archive';
	return host.replace(/^www\./, '').split('.').slice(-2, -1)[0] || 'Video';
}

/**
 * Whether a replay's playlist answers from here, and how long it plays in minutes (its first
 * quality's pieces). A slow ok.ru CDN host that never answers must not hold up the whole answer
 * or be picked over a host that does: both checks are short, and a playlist that didn't answer
 * is `ok: false` even though its address was made. Archive files skip this (their length is known).
 */
async function inspectPlaylist(relayUrl: string): Promise<{ minutes: number | null; ok: boolean }> {
	try {
		const master = new URL(new URL(relayUrl, 'http://x').searchParams.get('u') ?? '');
		let current = master;
		let text = await textOf(current, liveHeadersFor(master), 1600);
		for (let depth = 0; depth < 2 && /^\s*#EXTM3U/.test(text) && text.includes('#EXT-X-STREAM-INF'); depth++) {
			const variant = text.split('\n').map((line) => line.trim()).find((line) => line && !line.startsWith('#'));
			if (!variant) return { minutes: null, ok: false };
			current = new URL(variant, current);
			text = await textOf(current, liveHeadersFor(master), 1000);
		}
		// The quality playlist itself has to answer and list pieces: a master that opens while its
		// CDN pieces time out mustn't be picked over one that really plays.
		if (!/^\s*#EXTM3U/.test(text) || !/#EXTINF:/.test(text)) return { minutes: null, ok: false };
		const seconds = [...text.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
		return { minutes: seconds > 0 ? seconds / 60 : null, ok: true };
	} catch {
		return { minutes: null, ok: false };
	}
}

const withinMs = <T>(work: Promise<T>, ms: number, fallback: T): Promise<T> => {
	let timer: ReturnType<typeof setTimeout> | undefined;
	return Promise.race([
		work,
		new Promise<T>((resolve) => {
			timer = setTimeout(() => resolve(fallback), ms);
		})
	]).finally(() => clearTimeout(timer));
};

async function textOf(url: URL, headers = liveHeadersFor(url), timeout = 2200): Promise<string> {
	// (Dailymotion's first playlist only answers a browser: see the relay.)
	if (/(^|\.)cdndirector\.dailymotion\.com$/.test(url.host)) {
		const answer = await withinMs(electronFetch(url.href, { headers }), timeout, { status: 0, body: '', error: 'timeout' });
		return answer.status === 200 ? answer.body : '';
	}
	try {
		const resp = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
		return resp.ok ? await resp.text() : '';
	} catch {
		return '';
	}
}

/**
 * The newest replays (under a day old, the ones that may not play yet) tried ahead, three at a
 * time and at most twelve a round, so Live TV only lists the ones that play: ones never tried first, so
 * a dozen that aren't up yet don't hold the others back. One that had only a condensed game is looked at
 * again after an hour: its card said "Condensed" until Catalog closed.
 */
export async function checkNewReplays(): Promise<void> {
	const list = await replayList().catch(() => []);
	const yesterday = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString().slice(0, 10);
	const due = (id: string) => {
		const tried = answers.get(`${id}|null`)?.at;
		return !tried || (condensedOnly.has(id) && Date.now() - tried > NOT_READY_MS);
	};
	const newest = list
		.filter((r) => r.date >= yesterday && due(r.id))
		.sort((a, b) => Number(replayNotReady(a.id)) - Number(replayNotReady(b.id)))
		.slice(0, 12);
	for (let i = 0; i < newest.length; i += 3) await Promise.all(newest.slice(i, i + 3).map((r) => replayAnswer(r, null)));
}
