import { error } from '@sveltejs/kit';
import { livePlaylist, plutoPlaylist } from '$lib/server/livePlaylist';
import { videoRefusalStatus } from '$lib/server/relayPieces';
import type { RequestHandler } from './$types';

/** A live channel's playlist: ?ch=<number>, or ?ch=pluto:<id> for Pluto TV's. */
export const GET: RequestHandler = async ({ url }) => {
	const channel = url.searchParams.get('ch') ?? '';
	const id = Number(channel);
	const pluto = channel.startsWith('pluto:');
	if (!pluto && !(Number.isInteger(id) && id > 0)) error(400, 'Which channel?');
	const answer = await (pluto ? plutoPlaylist(channel.slice('pluto:'.length)) : livePlaylist(id));
	if (answer.redirect) return new Response(null, { status: 302, headers: { Location: answer.redirect, 'Cache-Control': 'no-store' } });
	if (answer.status !== 200) error(videoRefusalStatus(answer.status), answer.text);
	return new Response(answer.text, { headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' } });
};
