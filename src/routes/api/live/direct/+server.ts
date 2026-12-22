import { error } from '@sveltejs/kit';
import { liveLink, liveTrouble, noteLiveTry } from '$lib/server/sources/daddylive';
import { isCdnChannel } from '$lib/server/sources/cdnlivetv';
import { isTvAppChannel } from '$lib/server/sources/thetvapp';
import { isStreamFreeChannel } from '$lib/server/sources/streamfree';
import { isOnDemandChannel } from '$lib/server/sources/ondemand';
import type { RequestHandler } from './$types';

/** Only DaddyLive ids use its hidden-window lookup; every other source's ids are HLS playlists. */
const playlistOnly = (id: number) => isCdnChannel(id) || isTvAppChannel(id) || isStreamFreeChannel(id) || isOnDemandChannel(id);
/** A slow hidden-window lookup must not hold the player's probe: answer "use the HLS playlist" and let it finish behind. */
const quickLink = (id: number, ms: number) => Promise.race([
	liveLink(id).catch(() => null),
	new Promise<null>((done) => setTimeout(() => done(null), ms).unref?.())
]);

/**
 * DaddyLive's rebuilt player gives a direct MP4 for a channel. The desktop player asks with HEAD
 * whether this channel has one; if not it uses /api/live/playlist (HLS). Roku/video clients can
 * use this URL for either: an HLS channel redirects there; a direct channel streams its MP4 here,
 * passing Range through so seeking and repeated pieces work.
 */
export const GET: RequestHandler = async ({ url, request }) => {
	const id = Number(url.searchParams.get('ch') ?? '');
	if (!Number.isInteger(id) || id <= 0) error(400, 'Which channel?');
	if (playlistOnly(id)) return new Response(null, { status: 302, headers: { Location: `/api/live/playlist?ch=${id}`, 'Cache-Control': 'no-store' } });
	let link = await liveLink(id);
	if (!link?.direct) return new Response(null, { status: 302, headers: { Location: `/api/live/playlist?ch=${id}`, 'Cache-Control': 'no-store' } });
	const fetchIt = (at: NonNullable<typeof link>) => fetch(at.url, {
		headers: { ...at.headers, ...(request.headers.get('range') ? { Range: request.headers.get('range')! } : {}) },
		redirect: 'follow', signal: AbortSignal.timeout(30_000)
	}).catch(() => null);
	let upstream = await fetchIt(link);
	if (!upstream?.ok || !upstream.body) {
		liveTrouble(id);
		link = await liveLink(id, true);
		if (!link?.direct) return new Response(null, { status: 302, headers: { Location: `/api/live/playlist?ch=${id}`, 'Cache-Control': 'no-store' } });
		upstream = await fetchIt(link);
	}
	if (!upstream?.ok || !upstream.body) { noteLiveTry(id, `direct ${upstream?.status ?? 'no answer'}`); return new Response('The channel\'s video did not answer', { status: 502, headers: { 'Cache-Control': 'no-store' } }); }
	noteLiveTry(id, 'played');
	const headers = new Headers({ 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
	for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
		const value = upstream.headers.get(name);
		if (value) headers.set(name, value);
	}
	if (!headers.has('content-type')) headers.set('content-type', 'video/mp4');
	if (!headers.has('accept-ranges')) headers.set('accept-ranges', 'bytes');
	return new Response(upstream.body, { status: upstream.status, headers });
};

export const HEAD: RequestHandler = async ({ url }) => {
	const id = Number(url.searchParams.get('ch') ?? '');
	if (!Number.isInteger(id) || id <= 0) error(400, 'Which channel?');
	if (playlistOnly(id)) return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
	const link = await quickLink(id, 3500);
	// 200 means "use this direct URL"; 204 means "keep using the HLS playlist" (GET redirects there).
	if (!link?.direct) return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
	return new Response(null, { status: 200, headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' } });
};
