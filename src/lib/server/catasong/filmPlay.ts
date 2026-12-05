import type { FilmHint } from './filmHints';
import { searchWords } from '../../gameSearch.ts';

export type FilmIdentity = { title: string; year: number | null; directorIds: number[]; castIds: number[] };

export function sameFilmCut(a: FilmIdentity, b: FilmIdentity): boolean {
	const title = searchWords(a.title);
	return Boolean(title && title === searchWords(b.title) && a.year && b.year && Math.abs(a.year - b.year) <= 1 &&
		a.directorIds.some((id) => b.directorIds.includes(id)) &&
		new Set(a.castIds.filter((id) => b.castIds.includes(id))).size >= 2);
}

export type Try = { id?: number; text: string; verdict: 'wrong' | 'series' | 'skip'; hints?: FilmHint[] };
export type Play = { tries: Try[]; done: boolean; won: boolean };
export type Guess = { id: number; title: string; year: number | null } | null;

export async function judgeFilm(
	answer: number, guess: Guess, play: Play, limit: number,
	clues: (id: number) => Promise<{ series: boolean; hints: FilmHint[]; sameCut?: boolean }>
): Promise<boolean> {
	if (play.done || (guess && play.tries.some((t) => t.id === guess.id))) return false;
	if (guess?.id === answer) {
		play.done = true;
		play.won = true;
		return true;
	}
	if (guess) {
		const { series, hints, sameCut } = await clues(guess.id);
		if (play.done || play.tries.some((t) => t.id === guess.id)) return false;
		if (sameCut) {
			play.done = true;
			play.won = true;
			return true;
		}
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
