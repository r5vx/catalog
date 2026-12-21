import { error, json } from '@sveltejs/kit';
import { liveLink } from '$lib/server/sources/daddylive';
import type { RequestHandler } from './$types';

/**
 * Roku's video node needs the streamFormat up front: DaddyLive's rebuilt player is direct MP4,
 * older channels go through the HLS playlist. The direct URL's GET/HEAD 302 still matters to
 * other clients, but Roku cannot switch the format after a 302, so ask before setting the content.
 */
export const GET: RequestHandler = async ({ url }) => {
	const id = Number(url.searchParams.get('ch') ?? '');
	if (!Number.isInteger(id) || id <= 0) error(400, 'Which channel?');
	const link = await liveLink(id);
	return json({ format: link?.direct ? 'mp4' : 'hls' });
};
