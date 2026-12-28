import { LEVELS as ANISONG_LEVELS, postersFor, warmDaily } from '$lib/server/catasong/anime';
import { allGenres, coversFor, genreList } from '$lib/server/catasong/daily';
import { previewManifest, LEVELS as FREEZE_LEVELS, warmIndex } from '$lib/server/catasong/movie';
import { myBests } from '$lib/server/gameScores';
import { listProfiles } from '$lib/server/db/queries';
import { currentProfile } from '$lib/server/profile';
import { contentVisibility } from '$lib/server/contentVisibility';

export function load() {
	const profile = currentProfile();
	const { hideAnime } = contentVisibility();
	warmIndex();
	// Guess the Anime opens on the day's song: it's downloaded while Games is open (not when anime is hidden).
	if (!hideAnime) try { warmDaily(); } catch {}
	const { key, addresses } = previewManifest();
	return {
		hideAnime,
		covers: coversFor('all').then(covers => covers.slice(0, 6)).catch(() => []),
		posters: hideAnime ? [] : postersFor('easy').slice(0, 6),
		frameKey: key,
		frames: addresses,
		// The leaderboard's choices, and this profile's own bests (friends' come from /api/games/leaderboard).
		leaderboard: {
			profile,
			hideAnime,
			anisongLevels: hideAnime ? [] : ANISONG_LEVELS.map(({ value, label }) => ({ value, label })),
			genres: allGenres(),
			mainGenres: genreList().map(({ key }) => key),
			freezeLevels: FREEZE_LEVELS.filter(({ value }) => value !== 'mine').map(({ value, label }) => ({ value, label })),
			mine: myBests(),
			myName: listProfiles().find((one) => one.id === profile)?.name ?? 'Me'
		}
	};
}
