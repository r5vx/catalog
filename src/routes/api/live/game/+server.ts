import { json } from '@sveltejs/kit';
import { liveGame } from '$lib/server/liveGames';
import type { RequestHandler } from './$types';

/** One game on the schedule (?id=), for the player's list of its other channels. */
export const GET: RequestHandler = async ({ url }) => {
	const id = url.searchParams.get('id');
	return json({ game: id ? await liveGame(id) : null });
};
