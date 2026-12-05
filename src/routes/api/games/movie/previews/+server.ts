import { error, json } from '@sveltejs/kit';
import { framePicture, isUsablePicture, previewManifest } from '$lib/server/catasong/movie';

export async function GET({ url }) {
	const { key, addresses, frames } = previewManifest();
	const images = await addresses;
	if (!url.searchParams.has('n')) return json({ key, addresses: images }, { headers: { 'Cache-Control': 'private, no-store' } });
	const n = Number(url.searchParams.get('n'));
	if (images[n] !== url.pathname + url.search) error(404, 'Preview not found.');
	const picture = await framePicture((await frames)[n]);
	if (!picture || !isUsablePicture(picture)) error(502, 'Preview unavailable.');
	return new Response(picture.bytes, { headers: { 'Content-Type': picture.type, 'Cache-Control': 'private, max-age=86400' } });
}
