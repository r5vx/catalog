import { redirect } from '@sveltejs/kit';
import { gameEnds } from '$lib/live';
import { liveContinueGame } from '$lib/server/db/queries';
import { findGameReplay } from '$lib/server/replaysFeed';
import type { PageServerLoad } from './$types';

/** A little after a sport's usual length, so overtime isn't treated as finished. */
const ENDED_GRACE = 30 * 60_000;

/**
 * A live game opened from Continue Watching after it has finished: play its matching replay when
 * Replays has one; otherwise show the ended state (never play whatever is on the channel now).
 */
export const load: PageServerLoad = async ({ url }) => {
	const gameId = url.searchParams.get('game');
	const live = url.searchParams.get('live');
	if (!gameId || !live || url.searchParams.has('replay') || url.searchParams.get('ended') === '1') return {};
	const game = liveContinueGame(gameId);
	if (!game || !game.start || Date.now() <= gameEnds(game) + ENDED_GRACE) return {};
	const replay = await findGameReplay(game).catch(() => null);
	if (replay) redirect(302, `/watch?${new URLSearchParams({ replay: replay.id, name: replay.title })}`);
	const params = new URLSearchParams(url.searchParams);
	params.delete('at');
	params.set('ended', '1');
	redirect(302, `/watch?${params}`);
};
