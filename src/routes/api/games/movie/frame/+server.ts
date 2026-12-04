import { error } from '@sveltejs/kit';
import { frameAddress } from '$lib/server/catasong/movie';

/** ?round=<token or today>&n=0–5 → that frame's picture, if the round has shown it (catasong/movie.ts). */
export async function GET({ url }) {
	const address = await frameAddress(url.searchParams.get('round') ?? '', Number(url.searchParams.get('n')));
	if (!address) error(404, 'Not shown yet.');
	const response = await fetch(address, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
	if (!response?.ok || !response.body) error(502, 'The frame didn’t load.');
	return new Response(response.body, {
		headers: { 'Content-Type': response.headers.get('content-type') ?? 'image/jpeg', 'Cache-Control': 'private, max-age=86400' }
	});
}
