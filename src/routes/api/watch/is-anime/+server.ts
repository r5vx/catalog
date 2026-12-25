import { json } from '@sveltejs/kit';
import { titleLanguage } from '$lib/server/likelyCopy';
import type { RequestHandler } from './$types';

/**
 * Whether a title is an anime, so the player starts it in Japanese, and its original language (`original`, "en"):
 * animeFilm.ts. ?title=&type=tv|movie&year=
 */
export const GET: RequestHandler = async ({ url }) => {
	const title = url.searchParams.get('title')?.trim() ?? '';
	const type = url.searchParams.get('type') === 'movie' ? 'movie' : 'tv';
	const answer = title ? await titleLanguage(title, type, url.searchParams.get('year') ?? '') : null;
	return json(answer ?? { anime: false, original: '' });
};
