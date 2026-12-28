import { redirect } from '@sveltejs/kit';
import { contentVisibility } from '$lib/server/contentVisibility';
import { bestStreaks, LEVELS, warm, warmMade } from '$lib/server/catasong/anime';
import { volume } from '$lib/server/catasong/daily';

export function load() {
	if (contentVisibility().hideAnime) redirect(307, '/games');
	// Warm Easy before the browser asks for the first round, and
	// so does a round for every other level whose list is already made.
	warm('easy');
	warmMade();
	return { levels: LEVELS, best: bestStreaks(), volume: volume() };
}
