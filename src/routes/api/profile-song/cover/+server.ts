import { json } from '@sveltejs/kit';
import { songCover } from '$lib/server/songCover';
import type { RequestHandler } from './$types';

/** A profile song's square album cover (src/lib/server/songCover.ts); '' when none was found. */
export const GET: RequestHandler = async ({ url }) => {
	const title = (url.searchParams.get('title') ?? '').slice(0, 160);
	const artist = (url.searchParams.get('artist') ?? '').slice(0, 120);
	return json({ cover: title ? await songCover(title, artist) : '' });
};
