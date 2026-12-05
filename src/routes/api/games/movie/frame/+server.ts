import { error } from '@sveltejs/kit';
import { frameAddress, framePicture, isUsablePicture } from '$lib/server/catasong/movie';

/** ?round=<token or today>&n=0–5 → that frame's picture, if the round has shown it (catasong/movie.ts). */
export async function GET({ url }) {
	const address = await frameAddress(url.searchParams.get('round') ?? '', Number(url.searchParams.get('n')));
	if (!address) error(404, 'Not shown yet.');
	// Usually downloaded already, when the round was made.
	const picture = await framePicture(address);
	if (!picture || !isUsablePicture(picture)) error(502, 'The frame didn’t load.');
	return new Response(picture.bytes, {
		headers: { 'Content-Type': picture.type, 'Cache-Control': 'private, max-age=86400' }
	});
}
