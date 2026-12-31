/**
 * Live TV's six sites as one: every game once, with all its channels, its teams' pictures, its
 * score, the channel it plays on with one click, and whether it's shown in the viewer's country.
 * For Live TV on the computer, the phones, the TVs and the Roku, and for the player.
 */
import { liveSavedList, unsaveLive } from './db/queries';
import { countryForRegion, countryOf } from './liveCountries';
import { withBestChannels } from './liveChannelPicks';
import { withLocal } from './liveLocal';
import { withScores } from './liveScores';
import type { AlwaysOn, LiveSite } from './liveSite';
import { triedLately } from './liveTries';
import { watchRegion } from './metadata/providers';
import { compared, sameGame, type Compared } from './sameGame';
import { cdnLiveTv } from './sources/cdnlivetv';
import { daddyLive } from './sources/daddylive';
import { onDemand } from './sources/ondemand';
import { streamFree } from './sources/streamfree';
import { tdtChannels } from './sources/tdtchannels';
import { theTvApp } from './sources/thetvapp';
import { withArt } from './teamArt';
import { gameEnds, goesBy, type LiveChannel, type LiveGame, type Sport } from '$lib/live';

/** The first one's words for a game are used: DaddyLive has the most games. */
export const LIVE_SITES: LiveSite[] = [daddyLive, cdnLiveTv, theTvApp, streamFree, onDemand, tdtChannels];

/** The site a channel is from, by its number. */
export const liveSiteOf = (channel: number): LiveSite | undefined => LIVE_SITES.find((site) => site.has(channel));

/** The two sites' entries for one game as one: the first's, with what only the other has. */
function joined(first: LiveGame, second: LiveGame, site: string): LiveGame {
	const channels = [...first.channels];
	for (const channel of second.channels) {
		if (channels.some((c) => c.id === channel.id)) continue;
		// "TNT Sports 2 UK" on two sites: the second says whose it is.
		channels.push(channels.some((c) => c.name === channel.name) ? { ...channel, name: `${channel.name} (${site})` } : channel);
	}
	const { guessed, ...game } = first;
	return {
		...game,
		...(guessed && (second.guessed ? { guessed } : { start: second.start })),
		sport: first.sport === 'other' ? second.sport : first.sport,
		league: first.league || second.league,
		art: first.art ?? second.art,
		channels,
		also: [...(first.also ?? []), second.id]
	};
}

/** Every site's games in one list, by when they start. Two on the same site are never one game: it knows its own. */
export function joinGames(lists: { site: string; games: LiveGame[] }[], now = Date.now()): LiveGame[] {
	let all: Compared[] = [];
	for (const { site, games } of lists) {
		const listed = games.filter((game) => game.channels.length).map(compared);
		const pairs = listed
			.flatMap((second) => all.map((first) => ({ first, second, apart: sameGame(first, second, now) })))
			.filter((pair): pair is typeof pair & { apart: number } => pair.apart !== null)
			.sort((a, b) => a.apart - b.apart);
		const taken = new Set<Compared>();
		for (const { first, second } of pairs) {
			if (taken.has(first) || taken.has(second)) continue;
			taken.add(first).add(second);
			first.game = joined(first.game, second.game, site);
		}
		all = [...all, ...listed.filter((one) => !taken.has(one))];
	}
	return all.map((one) => one.game).sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

/** `wait`: at most this long for each site whose games are old (else a moment, when it has none to show). */
const listed = async (wait?: number) =>
	joinGames(await Promise.all(LIVE_SITES.map(async (site) => ({ site: site.name, games: await site.games(wait).catch(() => []) }))));

/** The games with pictures and scores. One past its usual end only stays while its score says it's still on. */
async function scored(wait?: number): Promise<LiveGame[]> {
	const games = await withScores(await withArt(await listed(wait), wait), wait);
	const now = Date.now();
	return games.filter((game) => gameEnds(game) > now || game.score?.state === 'in');
}

const loadSiteChannels = (): Promise<AlwaysOn[][]> => Promise.all(LIVE_SITES.map((site) => site.channels().catch(() => [])));

/** Every channel that isn't one game's, with the sports it's for: what its name says, and what it shows today or tomorrow. */
function channelsFrom(games: LiveGame[], all: AlwaysOn[]): LiveChannel[] {
	const showing = new Map<number, Set<Sport>>();
	for (const { sport, channels } of games) for (const { id } of channels) showing.set(id, (showing.get(id) ?? new Set()).add(sport));
	const tried = triedLately();
	// DaddyLive's 18+ channel placeholders are never listed, also from an older kept list.
	return all.filter(({ name }) => !/^\s*18\s*\+/i.test(name)).map(({ id, name, sport, country }) => {
		const sports = new Set(showing.get(id));
		if (sport && (sport !== 'other' || !sports.size)) sports.add(sport);
		return { id, name, country, sports: [...sports], tried: tried.get(id) ?? null };
	});
}

export async function liveChannels(games: LiveGame[] = []): Promise<LiveChannel[]> {
	return channelsFrom(games, (await loadSiteChannels()).flat());
}

/** Everything Live TV shows. `more`: a site is still being asked for games, so there's more in a moment. */
export async function liveGuide(wait?: number): Promise<{ games: LiveGame[]; channels: LiveChannel[]; home: string; more: boolean }> {
	// Start the channel lists before waiting on games/art/scores: DaddyLive's list can take seconds.
	const siteChannels = loadSiteChannels();
	const found = await scored(wait);
	const channels = channelsFrom(found, (await siteChannels).flat());
	const countries = new Map(channels.map((c) => [c.id, c.country]));
	const from = (channel: { id: number; name: string }) => countries.get(channel.id) || countryOf(channel.name);
	const home = countryForRegion(watchRegion());
	return { games: withLocal(withBestChannels(found, from, home), from, home), channels, home, more: LIVE_SITES.some((site) => site.waiting()) };
}

/** The scores alone, by the games' ids. */
export async function liveScores() {
	return Object.fromEntries((await scored()).filter((game) => game.score).map((game) => [game.id, game.score!]));
}

/** One game, by the id any of its sites gave it, with all its channels (not its picture or score: those can take a while). */
export async function liveGame(id: string): Promise<LiveGame | null> {
	const [games, channels] = await Promise.all([listed(), liveChannels()]);
	const game = games.find((one) => goesBy(one, id));
	if (!game) return null;
	const countries = new Map(channels.map((c) => [c.id, c.country]));
	return withBestChannels([game], (channel) => countries.get(channel.id) || countryOf(channel.name), countryForRegion(watchRegion()))[0];
}

/** A saved game stays this long after it ends, then goes. */
const SAVED_AFTER_MS = 6 * 60 * 60 * 1000;

/**
 * The games this profile saved, each once: as they're listed now (also when a site changed the
 * time or the name, and so the id), else as they were saved.
 */
export function savedGames(games: LiveGame[]): LiveGame[] {
	const now = Date.now();
	const found = new Map<string, LiveGame>();
	for (const row of liveSavedList().filter((r) => r.kind === 'game')) {
		let saved: LiveGame | null = null;
		try {
			saved = JSON.parse(row.data ?? 'null');
		} catch {}
		// (A score from when it was saved would keep it "on now".)
		if (saved) saved.score = undefined;
		const one = saved && compared(saved);
		const game = games.find((g) => goesBy(g, row.key)) ?? (one && games.find((g) => sameGame(one, compared(g), now) !== null)) ?? saved;
		if (!game || gameEnds(game) + SAVED_AFTER_MS < now) unsaveLive('game', row.key);
		else {
			// The id it was saved by goes along: it's taken off by that one.
			const { also = [] } = found.get(game.id) ?? game;
			found.set(game.id, { ...game, also: row.key === game.id || also.includes(row.key) ? also : [...also, row.key] });
		}
	}
	return [...found.values()].sort((a, b) => a.start - b.start);
}

/** The channels this profile watched lately that can still be played (a game's own ones go with the game). */
export const recentChannels = () =>
	liveSavedList()
		.filter((r) => r.kind === 'recent' && liveSiteOf(Number(r.key))?.lists(Number(r.key)))
		.map((r) => ({ id: Number(r.key), name: r.name }));
