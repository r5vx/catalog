/**
 * One click to watch a game (the owner's pick of ideas, 2026-10-25): which of its channels to
 * play. Learned from what played here: a channel that played a minute counts for the game's
 * league (and its sport), one that wouldn't play, or was left within a minute, counts against.
 * Until there's any of that: Where to watch's country first, then the English-speaking ones,
 * then the rest, in the schedule's order. Kept for this computer (every profile watches the
 * same channels), in the library.
 */
import { getOrderCache, saveOrderCache } from './db/queries';
import type { LiveGame } from '$lib/live';

const KEY = 'live-channel-picks';
type Tally = { ok: number; bad: number };
type Picks = Record<string, Record<string, Tally>>;

const ENGLISH = new Set(['USA', 'UK', 'Canada', 'Ireland', 'Australia', 'New Zealand']);

/**
 * The league's own game feeds: when the schedule lists one for a game, it shows that game, start
 * to end. A network channel like "CBS USA" is one city's station: it shows the game only if that
 * city gets it, and its own programs after (the Chargers–Texans game ran past 7 pm on the East
 * Coast; CBS USA was showing ads and 60 Minutes while Sunday Ticket had the 4th quarter,
 * 2026-11-08). These have no country, so the country rule used to put CBS USA first.
 */
const GAME_FEED = /sunday ticket|league pass|nhl gamecenter/i;

/** A channel as the tally knows it: by its number, or by its name on the sites that give every game channels of its own. */
const known = (channel: { id: number; name: string }) => (channel.id < 100_000 ? String(channel.id) : channel.name);

function picks(): Picks {
	return (getOrderCache(KEY)?.value as Picks | undefined) ?? {};
}

/** A channel played for a minute (`ok`) or didn't, for a game of `league` in `sport`. */
export function noteChannelPlayed(league: string, sport: string, channel: { id: number; name: string }, ok: boolean): void {
	const all = picks();
	for (const key of [league ? `league:${league}` : '', sport ? `sport:${sport}` : ''].filter(Boolean)) {
		const tally = ((all[key] ??= {})[known(channel)] ??= { ok: 0, bad: 0 });
		if (ok) tally.ok++;
		else tally.bad++;
	}
	saveOrderCache(KEY, all, Date.now());
}

/** The channel to play each game on (`best`); `from`: the country a channel is from, `home`: Where to watch's. */
export function withBestChannels(games: LiveGame[], from: (channel: { id: number; name: string }) => string, home: string): LiveGame[] {
	const all = picks();
	return games.map((game) => {
		if (!game.channels.length) return game;
		const league = all[`league:${game.league}`] ?? {};
		const sport = all[`sport:${game.sport}`] ?? {};
		const score = (channel: { id: number; name: string }) => {
			const here = league[known(channel)] ?? { ok: 0, bad: 0 };
			const anyGame = sport[known(channel)] ?? { ok: 0, bad: 0 };
			const country = from(channel);
			return here.ok * 3 - here.bad * 4 + (anyGame.ok - anyGame.bad) * 0.5 + (!country ? 0 : country === home ? 2 : ENGLISH.has(country) ? 1 : -1);
		};
		// The game's own feeds come first, unless they've failed here more often than they've played.
		const feeds = game.channels.filter((c) => {
			const here = league[known(c)];
			return GAME_FEED.test(c.name) && (!here || here.ok >= here.bad);
		});
		const [best] = (feeds.length ? feeds : game.channels).map((c) => ({ id: c.id, score: score(c) })).sort((a, b) => b.score - a.score);
		return { ...game, best: best.id };
	});
}
