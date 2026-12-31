import { json } from '@sveltejs/kit';
import { liveGuide, recentChannels, savedGames } from '$lib/server/liveGames';
import { liveSavedList, liveSports, recentReplays } from '$lib/server/db/queries';
import { warmChannelReplays } from '$lib/server/replayAnswer';
import type { LiveGuide, TeamArt } from '$lib/live';
import type { RequestHandler } from './$types';

/**
 * Everything Live TV shows (server/liveGames.ts): the games, the channels, what this profile saved
 * and watched lately, and whether this computer can play them (only the desktop app can).
 */
export const GET: RequestHandler = async () => {
	const { games, channels, home, more } = await liveGuide();
	const saved = liveSavedList();
	warmChannelReplays();
	return json({
		games,
		channels,
		more,
		savedGames: savedGames(games),
		savedChannels: saved.filter((r) => r.kind === 'channel').map((r) => ({ id: Number(r.key), name: r.name })),
		recent: recentChannels(),
		// Replays watched lately, with how far each got (Recently watched).
		recentReplays: recentReplays().slice(0, 8),
		playable: typeof process.send === 'function',
		// The sports this profile picked (null: asked the first time Live TV opens).
		sports: liveSports(),
		// Favorite teams (their games come first, under "Your teams").
		teams: saved
			.filter((r) => r.kind === 'team')
			.flatMap((r) => {
				try {
					return [JSON.parse(r.data ?? '') as TeamArt];
				} catch {
					return [];
				}
			}),
		// Where to watch's country, if it has channels: the Channels list starts filtered to it (else every country).
		homeCountry: home && channels.some((c) => c.country === home) ? home : ''
	} satisfies LiveGuide);
};
