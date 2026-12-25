import { json, error } from '@sveltejs/kit';
import { seasonEpisodes } from '$lib/server/tvEpisodes';
import type { RequestHandler } from './$types';

/**
 * One of TMDB's seasons, for the episode lists on title pages (src/lib/seasonEpisodes.ts).
 * ?show=<TMDB id>&season=<n>
 */
export const GET: RequestHandler = async ({ url }) => {
	const show = Number(url.searchParams.get('show'));
	const season = Number(url.searchParams.get('season'));
	if (!show || !Number.isInteger(season) || season < 0 || !url.searchParams.has('season')) error(400, 'Which season?');

	return json({ episodes: await seasonEpisodes(show, season) });
};
