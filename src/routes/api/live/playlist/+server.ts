import { livePlaylist, plutoPlaylist } from '$lib/server/livePlaylist';
import { videoRefusalStatus } from '$lib/server/relayPieces';
import type { RequestHandler } from './$types';

const NOT_KEPT = { 'Cache-Control': 'no-store' };
const refused = (text: string, status: number) => new Response(text, { status, headers: { ...NOT_KEPT, 'Content-Type': 'text/plain; charset=utf-8' } });

/**
 * A live channel's playlist: ?ch=<number>, or ?ch=pluto:<id> for Pluto TV's.
 *
 * A channel whose server doesn't answer is an ordinary answer here (502), not a thrown error: it
 * happens on channels that are off the air, and the player moves on to the next one. Thrown from
 * here it went to hooks.server.ts as a "Server error" problem report (owner's report #383, the
 * Perth Scorchers live game, 2026-12-30).
 */
export const GET: RequestHandler = async ({ url }) => {
	const channel = url.searchParams.get('ch') ?? '';
	const id = Number(channel);
	const pluto = channel.startsWith('pluto:');
	if (!pluto && !(Number.isInteger(id) && id > 0)) return refused('Which channel?', 400);
	let answer;
	try {
		answer = await (pluto ? plutoPlaylist(channel.slice('pluto:'.length)) : livePlaylist(id));
	} catch {
		// (An upstream failure while reading a channel is still an ordinary 502 answer, not a report.)
		return refused("The channel's server didn't answer", 502);
	}
	if (answer.redirect) return new Response(null, { status: 302, headers: { Location: answer.redirect, ...NOT_KEPT } });
	if (answer.status !== 200) return refused(answer.text, videoRefusalStatus(answer.status));
	return new Response(answer.text, { headers: { 'Content-Type': 'application/vnd.apple.mpegurl', ...NOT_KEPT } });
};
