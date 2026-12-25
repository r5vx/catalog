import { error, json } from '@sveltejs/kit';
import { catalogDesktop } from '$lib/youtubeDevice';
import { autoCaptions, isVideoId, keptPiece, keptUntil, listedFrom, mainPlaylist, openVideo, readIndex, startCapture, trackPlaylist } from '$lib/server/youtube';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request, url }) => {
	if (params.file !== 'captions.json' || !isVideoId(params.id)) return error(404, 'Not found');
	if (request.headers.get('origin') !== url.origin || !catalogDesktop(request.headers.get('user-agent') ?? '')) return error(403, 'Desktop playback required');
	if (request.headers.get('content-type') !== 'application/json') return error(415, 'JSON required');
	const tracks = await autoCaptions(params.id);
	if (!tracks) return error(404, 'Captions unavailable');
	return json({id:params.id, tracks}, {headers:{'Cache-Control':'no-store'}});
};

const PLAYLIST = { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' };

/**
 * A kept YouTube video as HLS (src/lib/server/youtube.ts): main.m3u8, video.m3u8, audio.m3u8 and the pieces.
 * `main.m3u8?at=`: to be watched from there on, whether it's kept yet or not. `from`, in the addresses that one
 * gives: where the list begins.
 */
export const GET: RequestHandler = async ({ params, url }) => {
	const { id, file } = params;
	if (!isVideoId(id) || !/^[\w.-]+$/.test(file)) return error(404, 'Not found');
	const seconds = (name: string) => Math.max(0, Math.floor(Number(url.searchParams.get(name)) || 0));
	const at = seconds('at');
	if (file === 'main.m3u8' && url.searchParams.has('at')) {
		const opened = await openVideo(id, { at });
		// (Not a 5xx: a player would ask again by itself, and wait as long again.)
		return opened.index ? new Response(mainPlaylist(opened.index, opened.from, at), { headers: PLAYLIST }) : error(404, opened.why);
	}
	const index = readIndex(id);
	if (!index || !index.video || !index.audio) return error(404, 'Not kept');
	if (file === 'main.m3u8') return new Response(mainPlaylist(index), { headers: PLAYLIST });
	// The whole video's length, known from the start: the playlists only list what's kept so far, so
	// the player's bar grew a few seconds at a time instead of showing the full length (owner, 2026-11-26).
	// (And from where to where it's in the list, for the place that's asked for.)
	const from = file === 'length.json' ? (listedFrom(index, at) ?? 0) : seconds('from');
	if (file === 'length.json') return json({ duration: index.duration || 0, from, until: keptUntil(index, from) }, { headers: { 'Cache-Control': 'no-store' } });
	if (file === 'video.m3u8' || file === 'audio.m3u8') {
		// (Catalog restarted part way: the hidden player carries on.)
		if (!index.done) startCapture(id, from, true);
		return new Response(trackPlaylist(index, file === 'video.m3u8' ? 'video' : 'audio', from), { headers: PLAYLIST });
	}
	const piece = /\.(mp4|m4s)$/.test(file) ? await keptPiece(id, file) : null;
	if (!piece) return error(404, 'Not found');
	return new Response(new Uint8Array(piece), {
		headers: { 'Content-Type': file.endsWith('.mp4') ? 'video/mp4' : 'video/iso.segment', 'Cache-Control': 'max-age=86400' }
	});
};
