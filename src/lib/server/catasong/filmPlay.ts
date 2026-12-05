import type { FilmHint } from './filmHints';

export type Try = { id?: number; text: string; verdict: 'wrong' | 'series' | 'skip'; hints?: FilmHint[] };
export type Play = { tries: Try[]; done: boolean; won: boolean };
export type Guess = { id: number; title: string; year: number | null } | null;

export async function judgeFilm(
	answer: number, guess: Guess, play: Play, limit: number,
	clues: (id: number) => Promise<{ series: boolean; hints: FilmHint[] }>
): Promise<boolean> {
	if (play.done || (guess && play.tries.some((t) => t.id === guess.id))) return false;
	if (guess?.id === answer) {
		play.done = true;
		play.won = true;
		return true;
	}
	if (guess) {
		const { series, hints } = await clues(guess.id);
		if (play.done || play.tries.some((t) => t.id === guess.id)) return false;
		play.tries.push({
			id: guess.id,
			text: guess.year ? `${guess.title} (${guess.year})` : guess.title,
			verdict: series ? 'series' : 'wrong',
			...(hints.length ? { hints } : {})
		});
	} else {
		play.tries.push({ text: 'Skipped', verdict: 'skip' });
	}
	play.done = play.tries.length >= limit;
	return play.done;
}
