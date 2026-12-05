import { bestStreaks, FRAMES, LEVELS, warm, warmIndex } from '$lib/server/catasong/movie';

export function load({ url }) {
	const mode = url.searchParams.get('m') === 'daily' ? 'daily' : 'endless';
	warmIndex();
	warm('easy');
	warm('hard');
	return { mode, frames: FRAMES, levels: LEVELS.map(({ value, label }) => ({ value, label })), best: bestStreaks() };
}
