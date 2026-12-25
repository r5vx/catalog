import { error, json } from '@sveltejs/kit';
import { liveSiteOf } from '$lib/server/liveGames';
import { daddyLive } from '$lib/server/sources/daddylive';
import type { RequestHandler } from './$types';

/**
 * The Roku's video player has to be told what's coming before it asks, and can't change its mind
 * after a redirect: a few of DaddyLive's channels are a video file, everything else is a playlist.
 */
export const GET: RequestHandler = async ({ url }) => {
	const id = Number(url.searchParams.get('ch') ?? '');
	const site = liveSiteOf(id);
	if (!site) error(400, 'Which channel?');
	return json({ format: site === daddyLive && (await site.link(id))?.direct ? 'mp4' : 'hls' });
};
