import { LEVELS as ANISONG_LEVELS, postersFor } from '$lib/server/catasong/anime';
import { coversFor, genreList } from '$lib/server/catasong/daily';
import { framesForShow, LEVELS as FREEZE_LEVELS } from '$lib/server/catasong/movie';
import { myBests } from '$lib/server/gameScores';
import { listProfiles } from '$lib/server/db/queries';
import { currentProfile } from '$lib/server/profile';

export function load() {
	const profile = currentProfile();
	return {
		covers: coversFor('all').then(covers => covers.slice(0, 6)).catch(() => []),
		posters: postersFor('easy').slice(0, 6),
		frames: framesForShow(3).catch(() => []),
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
