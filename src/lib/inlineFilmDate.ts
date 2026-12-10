export function inlineFilmDate(film: { date?: string; year: number | null }): string | null {
	return film.date || (film.year ? `${film.year}-07-01` : null);
}
