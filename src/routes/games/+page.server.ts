import { LEVELS as ANISONG_LEVELS, postersFor } from '$lib/server/catasong/anime';
import { coversFor, genreList } from '$lib/server/catasong/daily';
import { framesForShow, LEVELS as FREEZE_LEVELS } from '$lib/server/catasong/movie';
import { myBests } from '$lib/server/gameScores';
import { listProfiles } from '$lib/server/db/queries';
import { currentProfile } from '$lib/server/profile';

/** A second at most for each game's pictures: the page never waits on Deezer or TMDB. */
const within = <T>(work: Promise<T>, fallback: T) =>
	Promise.race([work.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), 1500))]);

export async function load() {
	const [covers, frames] = await Promise.all([within(coversFor('all'), []), within(framesForShow(3), [])]);
	const profile = currentProfile();
	return {
		covers: covers.slice(0, 6),
		posters: postersFor('easy').slice(0, 6),
		frames,
		// The leaderboard's choices, and this profile's own bests (friends' come from /api/games/leaderboard).
		leaderboard: {
			anisongLevels: ANISONG_LEVELS.map(({ value, label }) => ({ value, label })),
			genres: genreList(),
			freezeLevels: FREEZE_LEVELS.map(({ value, label }) => ({ value, label })),
			mine: myBests(),
			myName: listProfiles().find((one) => one.id === profile)?.name ?? 'Me'
		}
	};
}
