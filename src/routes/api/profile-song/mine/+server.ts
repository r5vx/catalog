import { json } from '@sveltejs/kit';
import { setMySong } from '$lib/server/profileSongs';
import type { RequestHandler } from './$types';

/**
 * The owner's own profile song, so it's kept on this computer and plays at once
 * (src/lib/server/profileSongs.ts). Sent by the profile page and when Catalog opens.
 * POST { account, videoId } — videoId '' when they have no song.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { account?: unknown; videoId?: unknown } | null;
	const account = typeof body?.account === 'string' ? body.account : '';
	const videoId = typeof body?.videoId === 'string' ? body.videoId : '';
	if (!account) return json({ ok: false }, { status: 400 });
	return json({ ok: true, ...setMySong(account, videoId) });
};
