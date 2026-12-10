import { json } from '@sveltejs/kit';
import { updateSongOwners } from '$lib/server/profileSongs';
import type { RequestHandler } from './$types';

/**
 * The Friends page hands over every friend's profile song (and the owner's own): the missing ones
 * are fetched ahead while Catalog is quiet, so opening a friend's profile plays at once; songs no
 * friend uses any more are deleted (src/lib/server/profileSongs.ts).
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { songs?: unknown; mine?: unknown } | null;
	const songs = Array.isArray(body?.songs)
		? (body.songs as { owner?: unknown; videoId?: unknown }[])
				.filter((s) => typeof s?.owner === 'string' && typeof s?.videoId === 'string')
				.slice(0, 300)
				.map((s) => ({ owner: s.owner as string, videoId: s.videoId as string }))
		: [];
	const mine = typeof body?.mine === 'string' ? body.mine : body?.mine === '' ? '' : null;
	return json({ ok: true, ...updateSongOwners(songs, mine) });
};
