import { allGenres, DAILY_GENRES, genreLabel, genreList, isGenre, MAIN_GENRES, STEPS, volume, warmMain } from '$lib/server/catasong/daily';

export function load({ url }) {
	const asked = url.searchParams.get('g');
	const genre = isGenre(asked) ? asked : MAIN_GENRES[0];
	const supportsDaily = DAILY_GENRES.includes(genre);
	// Daily is only for the main 3 (Rap, Rock, Pop); every other genre is Endless.
	const mode = !supportsDaily || url.searchParams.get('m') === 'endless' ? 'endless' : 'daily';
	warmMain();
	return { genre, mode, supportsDaily, label: genreLabel(genre), main: MAIN_GENRES, dailyGenres: DAILY_GENRES, genres: genreList(), allGenres: allGenres(), steps: STEPS, volume: volume() };
}
