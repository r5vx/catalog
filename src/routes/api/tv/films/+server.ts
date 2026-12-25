import { json } from '@sveltejs/kit';
import { filmsOfShow, isAnimeShow } from '$lib/server/showFilms';
import { tmdbShow } from '$lib/server/combinedEpisodes';
import { isWatched } from '$lib/constants';
import { findEntryByTitle, findEntryByTmdb, getWatchProgress } from '$lib/server/db/queries';
import type { RequestHandler } from './$types';

/**
 * ?show=<TMDB show id> (or ?title=...&year=...) → `films`: an anime's films, oldest first, for its
 * Specials tab; `anime`: whether the show is one (its OVAs then go between its episodes, inlineExtras.ts).
 */
export const GET: RequestHandler = async ({ url }) => {
	let show = Number(url.searchParams.get('show'));
	if (!Number.isInteger(show) || show <= 0) {
		const title = url.searchParams.get('title')?.trim();
		const year = url.searchParams.get('year')?.trim() ?? '';
		if (!title) return json({ anime: false, films: [] });
		const found = await tmdbShow(title, year).catch(() => null);
		if (!found?.id) return json({ anime: false, films: [] });
		show = found.id;
	}
	const [list, anime] = await Promise.all([filmsOfShow(show).catch(() => []), isAnimeShow(show).catch(() => false)]);
	const films = list.map((film) => {
		const left = getWatchProgress(film.title, 'movie', 0, 0);
		const seen = Boolean(left?.duration && left.currentTime >= left.duration * 0.9 && (!left.tmdbId || left.tmdbId === film.id));
		const entry = findEntryByTmdb('movie', film.id) ?? findEntryByTitle(film.title, String(film.year ?? ''), 'movie', film.id);
		const completed = isWatched(entry?.status);
		return { ...film, watched: seen || completed, completed };
	});
	return json({ anime, films });
};
