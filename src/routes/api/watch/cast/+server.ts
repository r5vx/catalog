import { json, error, type RequestHandler } from '@sveltejs/kit';
import { fetchCast, fetchEpisodeCast } from '$lib/server/metadata/tmdb';

export const GET: RequestHandler = async ({ url }) => {
	const title = url.searchParams.get('title')?.trim();
	const type = (url.searchParams.get('type') ?? 'movie') as 'movie' | 'tv';
	const season = Number(url.searchParams.get('season') ?? 0);
	const episode = Number(url.searchParams.get('episode') ?? 0);
	const id = Number(url.searchParams.get('tmdb'));
	const tmdbId = id > 0 && Number.isSafeInteger(id) ? id : undefined;
	const date = url.searchParams.get('date') ?? '';

	if (!title) return error(400, 'Missing title');

	const cast = type === 'tv' && season > 0 && episode > 0
		? await fetchEpisodeCast(title, season, episode, tmdbId, /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '')
		: await fetchCast(title, type, tmdbId);
	return json(cast);
};
