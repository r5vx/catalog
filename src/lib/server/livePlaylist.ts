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
import { plutoLiveLink } from './sources/pluto';

/** `redirect`: it's a video file, played from there. */
export type LiveAnswer = { status: number; text: string; redirect?: string };

const get = (address: string, headers: Record<string, string>) => fetch(address, { headers, signal: AbortSignal.timeout(15_000) }).catch(() => null);

/** The playlist with every address in it through the relay. */
function relayed(text: string, base: string, headers: Record<string, string>): string {
	const through = (address: string) => {
		const full = new URL(address, base);
		trustLiveHost(full, headers);
		return `/api/watch/relay?u=${encodeURIComponent(full.href)}`;
	};
	return text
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
	let link = await site.link(id);
	if (!link) throw new Error('no link');
	let resp = link.direct ? null : await get(link.url, link.headers);
	// Its token ran out early, or its server refused: a new one, once.
	if (!link.direct && !resp?.ok) {
		site.trouble(id);
		link = await site.link(id, true);
		if (!link) throw new Error(`playlist ${resp?.status ?? 'no answer'}, then no fresh link`);
		resp = link.direct ? null : await get(link.url, link.headers);
	}
	if (link.direct) return { status: 200, text: '', redirect: `/api/live/direct?ch=${id}` };
	if (!resp?.ok) throw new Error(`playlist ${resp?.status ?? 'no answer'} twice`);
	let base = resp.url || link.url;
	let text = await resp.text();
	if (text.includes('#EXT-X-STREAM-INF')) {
		const address = sharpest(text);
		if (!address) throw new Error('no stream in its playlist');
		base = new URL(address, base).href;
		const chosen = await get(base, link.headers);
		if (!chosen?.ok) throw new Error(`quality playlist ${chosen?.status ?? 'no answer'}`);
		text = await chosen.text();
	}
	if (link.key) {
		text = await openSealedPlaylist(text, link.key).catch(() => {
			throw new Error("sealed playlist wouldn't open");
		});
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
	const site = liveSiteOf(id);
	if (!site) return Promise.resolve({ status: 404, text: 'No such channel' });
	const note = (result: string) => noteLiveTry(id, site.server?.(id) ?? site.name, result);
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
			site.trouble(id);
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
	let link = await plutoLiveLink(channel);
	let resp = link && (await get(link.url, link.headers));
	if (link && !resp?.ok) {
		link = await plutoLiveLink(channel, true);
		resp = link && (await get(link.url, link.headers));
	}
	if (!link || !resp?.ok) return { status: 502, text: "The channel's server didn't answer" };
	return { status: 200, text: relayed(await resp.text(), resp.url || link.url, link.headers) };
}
