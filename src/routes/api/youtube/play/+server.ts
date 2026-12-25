import { error, json } from '@sveltejs/kit';
import { isVideoId, openVideo } from '$lib/server/youtube';
import { rokuSay } from '$lib/server/rokuWords';
import type { RequestHandler } from './$types';

/**
 * Starts a YouTube video for a Roku: the desktop app's hidden player keeps its pieces (electron/youtubeHelper.cjs), and
 * this answers once there's enough to start (12 s of both picture and sound), with the stream's address. `from`: a
 * place further in, which the hidden player then moves to.
 */
export const GET: RequestHandler = async ({ url }) => {
	const id = url.searchParams.get('v') ?? '';
	if (!isVideoId(id)) return error(400, 'Missing v');
	const opened = await openVideo(id, { at: Number(url.searchParams.get('from')) || 0, seconds: 12 });
	if (!opened.index) return json({ error: (await rokuSay())(opened.why) }, { status: 502 });
	return json({ url: opened.url, duration: opened.index.duration, height: opened.index.height });
};
