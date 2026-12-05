import { bestStreaks, LEVELS, warm, warmMade } from '$lib/server/catasong/anime';
import { volume } from '$lib/server/catasong/daily';

export function load() {
	// Warm Easy before the browser asks for the first round, and
	// so does a round for every other level whose list is already made.
	warm('easy');
	warmMade();
	return { levels: LEVELS, best: bestStreaks(), volume: volume() };
}
