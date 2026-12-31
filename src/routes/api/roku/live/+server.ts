import { json } from '@sveltejs/kit';
import { liveGuide, recentChannels, savedGames } from '$lib/server/liveGames';
import { recentReplayItems } from '$lib/server/replaysFeed';
import { channelReplays } from '$lib/server/replayAnswer';
import { mergeReplayFeed } from '$lib/server/sources/replayFeed';
import { rokuReplayItem } from '$lib/server/rokuReplays';
import { liveSavedList, liveSports, recentReplays } from '$lib/server/db/queries';
import { rokuCountry, rokuSay } from '$lib/server/rokuWords';
import { SPORTS, SPORT_COLORS, sportPicture, channelsBestFirst, hasFavorite, inOrder, scoreText, countryRank, gameEnds, isOnNow, sportLabel, whenText, type LiveGame } from '$lib/live';
import type { RequestHandler } from './$types';

/**
 * Live TV on the Roku (as on Catalog's Live TV): saved games, games on now, then each sport's
 * next games (the next twelve hours), with the channels showing each. Kept small: the Roku
 * reads it all at once. Its playlist is /api/live/playlist?ch=<channel>.
 */
export const GET: RequestHandler = async ({ url }) => {
	const origin = url.origin;
	// Only the sports this profile picked on the Fire TV or the computer (all until it has).
	const picked = liveSports();
	const { games: allGames, channels: allChannels, home } = await liveGuide();
	// (The Roku has no "Other countries": the viewer's own country's games only, as Live TV starts.)
	const games = allGames.filter((g) => (!picked?.length || picked.includes(g.sport)) && g.local !== false);
	const now = Date.now();
	const say = await rokuSay();
	const country = rokuCountry();
	const item = (game: LiveGame) => ({
		id: game.id,
		game: game.id,
		label: game.title,
		sub: say([game.score && game.score.state !== 'pre' ? `${scoreText(game.score)} · ${game.score.detail}` : whenText(game, now), game.league].filter(Boolean).join(' · ')),
		on: isOnNow(game, now),
		// The one-click channel first (liveChannelPicks.ts).
		channels: channelsBestFirst(game).slice(0, 12),
		// Its picture (as the Fire TV's): both teams' logos and colors, else the sport's color and name.
		logos: game.art?.teams.map((t) => ({ logo: t.logo, color: t.color })) ?? [],
		sport: say(sportLabel(game.sport)),
		sportColor: SPORT_COLORS[game.sport],
		sportPicture: new URL(sportPicture(game.sport), origin).href,
		// A TV show's own picture (showArt.ts), shown like a replay's.
		poster: game.poster ?? ''
	});
	const saved = savedGames(allGames).filter((g) => gameEnds(g) > now || isOnNow(g, now));
	// The channels, as the Fire TV's Channels: showing a game now first, then Where to watch's
	// country, then American, British and Canadian sports channels.
	const showing = new Map<number, LiveGame>();
	for (const g of games) if (isOnNow(g, now)) for (const c of g.channels) if (!showing.has(c.id)) showing.set(c.id, g);
	const channels = allChannels
		.filter((c) => c.sports.length || showing.has(c.id))
		.sort((a, b) => Number(showing.has(b.id)) - Number(showing.has(a.id)) || countryRank(a.country, home) - countryRank(b.country, home) || a.name.localeCompare(b.name))
		.slice(0, 150)
		.map((c) => ({ id: `channel-${c.id}`, label: c.name, sub: showing.get(c.id)?.title ?? country(c.country), on: showing.has(c.id), channels: [{ id: c.id, name: c.name }], game: showing.get(c.id)?.id ?? '' }));
	// Favorite teams (picked on the Fire TV or the computer): their games first, and in a row.
	const favorites = new Set(liveSavedList().filter((r) => r.kind === 'team').map((r) => r.key));
	const fav = (g: LiveGame) => Number(hasFavorite(g, favorites));
	// Replays: recent site games, local archives and the official channels' games, newest first.
	// The 124k channel feed is prepared once and kept; wait only briefly when it is still cold
	// (Live TV's guide warms it), and never check YouTube listings for 120 videos on every Roku
	// Live open - /api/roku/replays checks those when searched.
	const replayItems: ReturnType<typeof rokuReplayItem>[] = [];
	try {
		const recent = await recentReplayItems();
		const allowed = picked?.length ? new Set(picked) : null;
		const recentGood = recent.filter((one) => !allowed || allowed.has(one.sport));
		let timer: ReturnType<typeof setTimeout> | undefined;
		const channels = await Promise.race([
			channelReplays().then((list) => list.channelReplayFeed()),
			new Promise<null>((resolve) => {
				timer = setTimeout(() => resolve(null), 1200);
				timer.unref?.();
			})
		]).finally(() => clearTimeout(timer));
		const items = channels ? mergeReplayFeed(recentGood, channels, { sports: picked ?? [] }).items : recentGood;
		for (const item of items.slice(0, 60)) replayItems.push(rokuReplayItem(item, origin, say));
	} catch {}
	// In the Fire TV's order: On now, Your teams, Saved, each sport, Channels. (The Roku knows four of them by these names,
	// and translates those itself: Saved, Recently watched, Channels and Replays.)
	const rows = [
		{ label: 'On now', items: games.filter((g) => isOnNow(g, now)).sort((a, b) => fav(b) - fav(a) || sportRank(a) - sportRank(b)).slice(0, 60).map(item) },
		{ label: 'Your teams', items: inOrder(allGames.filter((g) => fav(g)), favorites, now).slice(0, 60).map(item) },
		{ label: 'Saved', items: saved.map(item) },
		// Replays (how far each got) and channels watched lately, as the Fire TV's Recently watched.
		{
			label: 'Recently watched',
			items: [
				...recentReplays().map((r) => ({
					id: `recent-${r.id}`,
					replay: r.id,
					label: r.title,
					sub: say(r.duration > 0 && r.currentTime / r.duration < 0.95 ? `${Math.max(1, Math.round((r.duration - r.currentTime) / 60))} min left · Replay` : 'Watched · Replay'),
					on: false,
					channels: [],
					game: '',
					poster: r.poster ?? '',
					logos: [],
					sport: say(sportLabel(r.sport)),
					sportColor: SPORT_COLORS[r.sport] ?? SPORT_COLORS.other,
					sportPicture: new URL(sportPicture(r.sport), origin).href
				})),
				...recentChannels().map((c) => ({ id: `recent-channel-${c.id}`, label: c.name, sub: say('Channel'), on: false, channels: [c], game: '', isChannel: true }))
			]
		},
		...SPORTS.map((sport) => ({
			label: say(sport.label),
			items: inOrder(games.filter((g) => g.sport === sport.key), favorites, now).slice(0, 60).map(item)
		})),
		{ label: 'Channels', items: channels },
		// Replays of past games (sources/replays.ts + publisherReplays.ts): played by `replay`.
		{ label: 'Replays', items: replayItems }
	].filter((row) => row.items.length);
	return json({ rows });
};

const sportRank = (game: LiveGame) => SPORTS.findIndex((s) => s.key === game.sport);
