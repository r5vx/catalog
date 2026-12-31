import { json } from '@sveltejs/kit';
import { fetchDetails } from '$lib/server/metadata/details';
import type { RequestHandler } from './$types';

/**
 * Trailer and movie release date for library entries. Goes through fetchDetails, which re-asks for
 * titles not out yet (a kept copy would keep saying "not released" long after it came out).
 */
export const GET: RequestHandler = async ({ url }) => {
	const source = url.searchParams.get('source') ?? '';
	const id = url.searchParams.get('id') ?? '';
	if (!(source === 'tmdb' && /^(movie|tv):\d+$/.test(id)) && !(source === 'anilist' && /^\d+$/.test(id))) return json({ releaseDate: null, trailerKey: null, trailerKeys: [] });
	const details = await fetchDetails(source, id).catch(() => null);
	return json({ releaseDate: id.startsWith('movie:') ? details?.releaseDate ?? null : null, trailerKey: details?.trailerKey ?? null, trailerKeys: details?.trailerKeys ?? (details?.trailerKey ? [details.trailerKey] : []) });
};
