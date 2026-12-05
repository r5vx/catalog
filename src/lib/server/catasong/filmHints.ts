export type Credits = {
	credits?: { crew?: { id?: number; job?: string; name?: string }[]; cast?: { id?: number }[] };
	production_companies?: { id?: number }[];
};

export type FilmCredits = { collection: number | null; directorIds: number[]; studioIds: number[] };
export type FilmHint = 'director' | 'studio';

const ids = (people: { id?: number }[]) =>
	[...new Set(people.flatMap(({ id }) => (id && id > 0 ? [id] : [])))];

export function filmCredits(details: Credits, collection: number | null): FilmCredits {
	return {
		collection,
		directorIds: ids((details.credits?.crew ?? []).filter(({ job }) => job === 'Director')),
		studioIds: ids(details.production_companies ?? [])
	};
}

export function filmHints(answer: FilmCredits, guess: FilmCredits | null): FilmHint[] {
	if (!guess) return [];
	const hints: FilmHint[] = [];
	if (guess.directorIds.some((id) => answer.directorIds.includes(id))) hints.push('director');
	if (guess.studioIds.some((id) => answer.studioIds.includes(id))) hints.push('studio');
	return hints;
}
