import { json } from '@sveltejs/kit';
import { filmsOfShow } from '$lib/server/showFilms';
import type { RequestHandler } from './$types';

/** ?show=<TMDB show id> → the anime's films, oldest first, for its Specials tab (showFilms.ts). */
export const GET: RequestHandler = async ({ url }) => {
	const show = Number(url.searchParams.get('show'));
	if (!Number.isInteger(show) || show <= 0) return json([]);
	return json(await filmsOfShow(show).catch(() => []));
};
