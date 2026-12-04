import { bestStreaks, FRAMES, LEVELS, warm, warmIndex } from '$lib/server/catasong/movie';

export function load({ url }) {
	// ?m=endless: a new film each time instead of the day's.
	const mode = url.searchParams.get('m') === 'endless' ? 'endless' : 'daily';
	// Easy's next film is looked for before Start is pressed.
	warmIndex();
	warm('easy');
	return { mode, frames: FRAMES, levels: LEVELS.map(({ value, label }) => ({ value, label })), best: bestStreaks() };
}
