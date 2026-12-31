/**
 * A live channel's playlist, at an address of Catalog's that stays the same while the one behind
 * it changes every two minutes (liveSite.ts). The player asks for it every few seconds, as live
 * playlists are. Its pieces (and any key) go through the relay with the headers they want, so
 * phones and TVs play them too.
 */
import { liveSiteOf } from './liveGames';
import { sharedLivePiece } from './liveShare';
import type { LiveSite } from './liveSite';
import { noteLiveTry } from './liveTries';
import { liveHeadersFor, trustLiveHost } from './relayHosts';
import { openSealedPlaylist } from './sources/daddylive';
import { plutoHeaders, plutoLiveLink } from './sources/pluto';

/** `redirect`: it's a video file, played from there. */
export type LiveAnswer = { status: number; text: string; redirect?: string };

// A live playlist is a few kilobytes and has to keep up with the channel: 7 s without an answer
// is a server that isn't playing it. (15 s twice made a dead channel hold the player's loading
// screen for half a minute before it tried another; owner's Perth game, 2026-12-30.)
const LIVE_ANSWER_MS = 7000;
// A whole channel's failover stays below the player's 22 s no-playlist watchdog.
const LIVE_FAILOVER_MS = 14_000;
const get = (address: string, headers: Record<string, string>, ms = LIVE_ANSWER_MS) =>
	fetch(address, { headers, signal: AbortSignal.timeout(Math.max(300, ms)) }).catch(() => null);

/** The playlist with every address in it through the relay. */
function relayed(text: string, base: string, headers: Record<string, string>, headerFor?: (url: URL) => Record<string, string>): string {
	const through = (address: string) => {
		const full = new URL(address, base);
		trustLiveHost(full, headerFor ? headerFor(full) : headers);
		return `/api/watch/relay?u=${encodeURIComponent(full.href)}`;
	};
	return text.replace(/^\uFEFF/, '')
		.split('\n')
		.map((line) => {
			const address = line.trim();
			if (!address) return line;
			return address.startsWith('#') ? line.replace(/URI="([^"]+)"/g, (_, uri: string) => `URI="${through(uri)}"`) : through(address);
		})
		.join('\n');
}

const lines = (text: string) => text.split('\n').map((line) => line.trim());

/** The address of the sharpest picture in a playlist that offers several. */
function sharpest(text: string): string | undefined {
	const all = lines(text);
	return all
		.flatMap((line, at) => {
			const address = line.startsWith('#EXT-X-STREAM-INF') && all.slice(at + 1).find((next) => next && !next.startsWith('#'));
			return address ? [{ address, bandwidth: Number(/BANDWIDTH=(\d+)/.exec(line)?.[1] ?? 0) }] : [];
		})
		.sort((a, b) => b.bandwidth - a.bandwidth)[0]?.address;
}

/** The playlist as its site has it now; throws why it couldn't be had. */
async function fromSite(site: LiveSite, id: number): Promise<LiveAnswer> {
	const tries = Math.max(1, site.attempts ?? 2);
	const deadline = Date.now() + LIVE_FAILOVER_MS;
	let lastProblem = 'no link';
	let fresh = false;
	const left = () => Math.max(0, deadline - Date.now());
	const withDeadline = <T>(work: Promise<T>, fallback: T): Promise<T> => {
		const ms = left();
		if (ms <= 0) return Promise.resolve(fallback);
		return new Promise<T>((resolve, reject) => {
			const timer = setTimeout(() => resolve(fallback), ms);
			timer.unref?.();
			work.then(resolve, reject).finally(() => clearTimeout(timer));
		});
	};
	for (let attempt = 0; attempt < tries && left() > 0; attempt++) {
		// Its token ran out early, its server refused, or it answered with an error page: a new
		// one, and on a site with several player servers, the next server in turn.
		let link = null as Awaited<ReturnType<LiveSite['link']>>;
		try {
			link = await withDeadline(site.link(id, fresh), null);
		} catch {
			link = null;
		}
		if (!link) {
			if (!attempt) {
				lastProblem = 'no link';
				// The channel list may still be loading: give it another go before giving up.
				if (site.waiting?.() && left() > 250) {
					await new Promise((resolve) => setTimeout(resolve, 250));
					continue;
				}
			} else lastProblem = `${lastProblem}, then no fresh link`;
			break;
		}
		if (link.direct) return { status: 200, text: '', redirect: `/api/live/direct?ch=${id}` };
		const fail = (problem: string) => {
			lastProblem = problem;
			site.trouble(id);
			fresh = true;
		};
		const resp = await get(link.url, link.headers, Math.min(LIVE_ANSWER_MS, left()));
		if (!resp?.ok) {
			fail(`playlist ${resp?.status ?? 'no answer'}`);
			continue;
		}
		try {
			let base = resp.url || link.url;
			let text = await resp.text();
			if (link.key) {
				text = await openSealedPlaylist(text, link.key).catch(() => '');
				if (!text.trimStart().startsWith('#EXTM3U')) {
					fail("sealed playlist wouldn't open");
					continue;
				}
			} else {
				// A 200 that is an HTML block page is not a playlist: move on to the next link.
				if (!text.trimStart().startsWith('#EXTM3U')) {
					fail('answer was not a playlist');
					continue;
				}
				if (text.includes('#EXT-X-STREAM-INF')) {
					const address = sharpest(text);
					if (!address) {
						fail('no stream in its playlist');
						continue;
					}
					base = new URL(address, base).href;
					const chosen = await get(base, link.headers, Math.min(LIVE_ANSWER_MS, left()));
					if (!chosen?.ok) {
						fail(`quality playlist ${chosen?.status ?? 'no answer'}`);
						continue;
					}
					text = await chosen.text();
					if (!text.trimStart().startsWith('#EXTM3U')) {
						fail('quality answer was not a playlist');
						continue;
					}
					// Use the final URL after redirects for relative pieces below.
					base = chosen.url || base;
				}
			}
			const firstPiece = lines(text).find((line) => line && !line.startsWith('#'));
			if (!link.key && firstPiece && firstPiece.length >= 24 && !/[\/.:?#&=]/.test(firstPiece)) {
				fail('sealed playlist without a key');
				continue;
			}
			const answer = relayed(text, base, link.pieces ?? link.headers);
			// The newest pieces fetched now, before any screen asks (liveShare.ts keeps them a minute): a
			// TV waited for each whole piece to come from the channel's server only once it asked, and a
			// slow one stopped the picture for a few seconds (college football on the Roku, 2026-11-08).
			for (const piece of lines(text).filter((line) => line && !line.startsWith('#')).slice(-3)) {
				const full = new URL(piece, base);
				void sharedLivePiece(full.href, liveHeadersFor(full)).catch(() => {});
			}
			return { status: 200, text: answer };
		} catch (problem) {
			fail(String((problem as Error)?.message || problem));
		}
	}
	throw new Error(lastProblem);
}

/**
 * Every screen watching a channel gets the same playlist for two seconds (liveShare.ts says why:
 * one download of each piece for all of them). It also means a channel that won't play moves to
 * its next player server once, not once per screen.
 */
const recent = new Map<number, { until: number; answer: Promise<LiveAnswer> }>();

export function livePlaylist(id: number): Promise<LiveAnswer> {
	const kept = recent.get(id);
	if (kept && kept.until > Date.now()) return kept.answer;
	if (kept) recent.delete(id);
	const site = liveSiteOf(id);
	if (!site) return Promise.resolve({ status: 404, text: 'No such channel' });
	const server = site.server?.(id) ?? site.name;
	const note = (result: string) => noteLiveTry(id, server, result);
	const entry = { until: Infinity, answer: fromSite(site, id) };
	entry.answer = entry.answer.then(
		(answer) => {
			entry.until = Date.now() + 2000;
			if (!answer.redirect) note('played');
			return answer;
		},
		(problem) => {
			// (Not kept: the next ask tries again.)
			recent.delete(id);
			note(String(problem?.message ?? problem));
			return { status: 502, text: "The channel's server didn't answer" };
		}
	);
	recent.set(id, entry);
	return entry.answer;
}

/**
 * A Pluto TV channel's playlist. The choice of qualities stays as it is: Pluto TV sends the sound
 * apart from the picture, and its server wants the same address asked again and again, or the two
 * drift apart and playing stops.
 */
export async function plutoPlaylist(channel: string): Promise<LiveAnswer> {
	const deadline = Date.now() + LIVE_FAILOVER_MS;
	const left = () => Math.max(0, deadline - Date.now());
	const raced = <T>(work: Promise<T>, fallback: T): Promise<T> => {
		const ms = left();
		if (ms <= 0) return Promise.resolve(fallback);
		return new Promise<T>((resolve) => {
			const timer = setTimeout(() => resolve(fallback), ms);
			timer.unref?.();
			work.then(resolve, () => resolve(fallback)).finally(() => clearTimeout(timer));
		});
	};
	let refreshed = false;
	let link = await raced(plutoLiveLink(channel), null);
	let resp = link && (await get(link.url, link.headers, Math.min(LIVE_ANSWER_MS, left())));
	if ((!link || !resp?.ok) && left() > 250) {
		refreshed = true;
		link = await raced(plutoLiveLink(channel, true), null);
		resp = link && (await get(link.url, link.headers, Math.min(LIVE_ANSWER_MS, left())));
	}
	if (!link || !resp?.ok) return { status: 502, text: "The channel's server didn't answer" };
	let base = resp.url || link.url;
	let text = await resp.text().catch(() => '');
	if (!text.trimStart().startsWith('#EXTM3U') && !refreshed && left() > 250) {
		// A block page served with 200 is not a playlist: try a fresh link once, within the deadline.
		refreshed = true;
		link = await raced(plutoLiveLink(channel, true), null);
		resp = link && (await get(link.url, link.headers, Math.min(LIVE_ANSWER_MS, left())));
		if (link && resp?.ok) {
			base = resp.url || link.url;
			text = await resp.text().catch(() => '');
		}
	}
	if (!link || !text.trimStart().startsWith('#EXTM3U')) return { status: 502, text: "The channel's server didn't answer" };
	return { status: 200, text: relayed(text, base, link.headers, (url) => plutoHeaders(url)) };
}
