import { error } from '@sveltejs/kit';
import { atsuPageAsset } from '$lib/server/mangaAtsumaru';
import { fetchAtsumaruImage, toonkotsuImageType } from '$lib/server/mangaProviders';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
	const url = atsuPageAsset(params.page);
	if (!url) error(404, 'Unknown Atsumaru image');
	const bytes = await fetchAtsumaruImage(url).catch(() => null);
	const type = bytes && toonkotsuImageType(bytes);
	if (!bytes || !type) error(502, 'Atsumaru image unavailable');
	return new Response(new Uint8Array(bytes), {
		headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600' }
	});
};
