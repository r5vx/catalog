import { error } from '@sveltejs/kit';
import { cloudPicture } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/**
 * A friend's background or picture logo for "Try their look" (src/lib/lookPictures.ts), or the
 * picture behind their profile page (`profile`), fetched from the meeting point as the profile looking. `?v=<number>` changes with each new one.
 */
export const GET: RequestHandler = async ({ params, url }) => {
	if (params.kind !== 'background' && params.kind !== 'logo' && params.kind !== 'profile') error(404, 'No such picture');
	const picture = await cloudPicture(params.id, params.kind, currentProfile(), url.searchParams.get('v') ?? '');
	if (!picture) error(404, 'No picture');
	return new Response(picture.bytes, {
		headers: { 'Content-Type': picture.type, 'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff' }
	});
};
