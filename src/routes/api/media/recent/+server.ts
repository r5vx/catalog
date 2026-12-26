import { error, json } from '@sveltejs/kit';
import { forgetPicture, isPictureKind, recentPictures } from '$lib/server/recentPictures';
import type { RequestHandler } from './$types';

/** The pictures picked lately for a spot (src/lib/RecentPictures.svelte). */
export const GET: RequestHandler = ({ url }) => {
	const kind = url.searchParams.get('kind');
	if (!isPictureKind(kind)) error(400);
	return json({ pictures: recentPictures(kind) });
};

/** Takes one off the list. */
export const DELETE: RequestHandler = async ({ request }) => {
	const { kind, url } = (await request.json().catch(() => null)) ?? {};
	if (!isPictureKind(kind) || typeof url !== 'string') error(400);
	forgetPicture(kind, url);
	return json({ pictures: recentPictures(kind) });
};
