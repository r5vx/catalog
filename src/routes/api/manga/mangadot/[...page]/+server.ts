import { error } from '@sveltejs/kit';
import { fetchMangadotImage, toonkotsuImageType } from '$lib/server/mangaProviders';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
	const parts = params.page.split('/');
	if (parts.length !== 3 || parts.some(part => !/^[a-zA-Z0-9._-]{1,120}$/.test(part) || part === '.' || part === '..')) error(404, 'Unknown MangaDot image');
	const url = 'https://mangadot.net/chapters/' + parts.map(encodeURIComponent).join('/');
	const bytes = await fetchMangadotImage(url).catch(() => null);
	const type = bytes && toonkotsuImageType(bytes);
	if (!bytes || !type) error(502, 'MangaDot image unavailable');
	return new Response(new Uint8Array(bytes), {
		headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600' }
	});
};
