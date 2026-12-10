import { error } from '@sveltejs/kit';
import { fetchToonkotsuImage, toonkotsuAssetRequest, toonkotsuImageType } from '$lib/server/mangaProviders';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
	const request = toonkotsuAssetRequest(params.asset, params.id, params.file);
	if (!request) error(404, 'Unknown Toonkotsu image');
	const bytes = await fetchToonkotsuImage(request).catch(() => null);
	const type = bytes && toonkotsuImageType(bytes);
	if (!bytes || !type) error(502, 'Toonkotsu image unavailable');
	return new Response(new Uint8Array(bytes), {
		headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600' }
	});
};
