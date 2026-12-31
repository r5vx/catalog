import { json } from '@sveltejs/kit';
import { liveGame } from '$lib/server/liveGames';
import { liveContinueGame } from '$lib/server/db/queries';
import type { LiveGame } from '$lib/live';
import type { RequestHandler } from './$types';

/**
 * One game on the schedule (?id=), for the player's list of its other channels. Once it has
 * left the schedule, a game reopened from Continue Watching still gets the channels it was
 * watched with, so the player can try another if the first channel is off.
 */
export const GET: RequestHandler = async ({ url }) => {
	const id = url.searchParams.get('id');
	if (!id) return json({ game: null });
	// Prefer the live schedule when it answers promptly (fresh channels, score, learned best
	// channel), but fall back to the kept Continue card so a slow schedule can't time out the
	// player's 8 s ask for a game it watched before.
	const kept = liveContinueGame(id);
	if (!kept) return json({ game: await liveGame(id) });
	const fresh = await Promise.race([
		liveGame(id).catch(() => null),
		new Promise<null>((resolve) => {
			const timer = setTimeout(() => resolve(null), 1500);
			timer.unref?.();
		})
	]);
	return json({ game: fresh ?? ({ ...kept, score: undefined } as LiveGame) });
};
