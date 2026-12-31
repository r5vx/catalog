import { error } from '@sveltejs/kit';
import { mangaDexImage } from '$lib/server/mangaProviders';
import type { RequestHandler } from './$types';

/**
 * One page of a MangaDex chapter (mangaProviders.ts `mangaDexImage`): MangaDex's image servers
 * refuse a browser's cross-site Referer, so the page comes through here with Catalog's own headers.
 * Pages of the newer, smaller "data-saver" set aren't used: the reader shows the full-size scans.
 */
export const GET: RequestHandler = async ({ params }) => {
	const index = Number(params.page);
	if (!/^\d{1,4}$/.test(params.page) || !Number.isInteger(index) || index < 0) error(400, 'Invalid page');
	const image = await mangaDexImage(params.chapter, index).catch(() => null);
	if (!image) error(502, 'Page unavailable');
	return new Response(Buffer.from(image.bytes), {
		headers: {
			'content-type': image.type,
			'cache-control': 'private, max-age=3600',
			'x-content-type-options': 'nosniff'
		}
	});
};
