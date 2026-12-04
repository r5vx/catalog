import { json } from '@sveltejs/kit';
import { leaderboard, myBests } from '$lib/server/gameScores';

/**
 * The Games page's leaderboard: { online, me, friends, mine, error }. `mine` is this profile's own
 * bests from this computer (always there, online or not); `me` and `friends` come from the meeting
 * point (gameScores.ts, worker GET /v1/games). error "old-server": the meeting point doesn't keep
 * games yet (its update goes out with the release).
 */
export async function GET() {
	const board = await leaderboard();
	return json({ ...board, mine: myBests() }, { headers: { 'Cache-Control': 'no-store' } });
}
