import { error, json } from '@sveltejs/kit';
import { hideFromContinueReading } from '$lib/server/mangaProgress';
import type { RequestHandler } from './$types';

/**
 * "Remove from Continue reading" on Home: takes a manga off that row and nothing else. It stays in
 * the library with its status and its read chapters (leaving the library is DELETE /api/manga).
 */
export const DELETE: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const series = typeof body?.series === 'string' && body.series.length <= 600 ? body.series : '';
	if (!series || !hideFromContinueReading(series)) error(400, 'Invalid manga');
	return json({ ok: true });
};
