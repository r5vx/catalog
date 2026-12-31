import { error } from '@sveltejs/kit';
import { noteLiveTry } from '$lib/server/liveTries';
import { daddyLive } from '$lib/server/sources/daddylive';
import type { RequestHandler } from './$types';

const NOT_KEPT = { 'Cache-Control': 'no-store' };
const toPlaylist = (id: number) => new Response(null, { status: 302, headers: { ...NOT_KEPT, Location: `/api/live/playlist?ch=${id}` } });

/** The channel's video file, for the few that have one (DaddyLive's rebuilt player); null for one with a playlist. */
async function file(id: number, fresh = false) {
	const link = daddyLive.has(id) ? await daddyLive.link(id, fresh) : null;
	return link?.direct ? link : null;
}

const channelOf = (url: URL) => {
	const id = Number(url.searchParams.get('ch') ?? '');
	if (!Number.isInteger(id) || id <= 0) error(400, 'Which channel?');
	return id;
};

/**
 * The channel's video file, sent on with what the player asks for (Range), so seeking works. One
 * with a playlist goes there instead: the Roku and other players can use this address for either.
 */
export const GET: RequestHandler = async ({ url, request }) => {
	const id = channelOf(url);
	const range = request.headers.get('range');
	let link = await file(id);
	if (!link) return toPlaylist(id);
	const ask = async () => {
		// The timeout covers connecting/headers only: once found, the body must keep streaming past 30 s.
		const control = new AbortController();
		const timer = setTimeout(() => control.abort(), 30_000);
		try {
			return await fetch(link!.url, { headers: { ...link!.headers, ...(range && { Range: range }) }, redirect: 'follow', signal: control.signal });
		} catch {
			return null;
		} finally {
			clearTimeout(timer);
		}
	};
	let found = await ask();
	if (!found?.ok || !found.body) {
		daddyLive.trouble(id);
		link = await file(id, true);
		if (!link) return toPlaylist(id);
		found = await ask();
	}
	const answered = found?.ok && found.body;
	noteLiveTry(id, daddyLive.server!(id), answered ? 'played' : `direct ${found?.status ?? 'no answer'}`);
	if (!answered) return new Response("The channel's server didn't answer", { status: 502, headers: NOT_KEPT });
	const headers = new Headers({ ...NOT_KEPT, 'Access-Control-Allow-Origin': '*', 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' });
	for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
		const value = found!.headers.get(name);
		if (value) headers.set(name, value);
	}
	return new Response(found!.body, { status: found!.status, headers });
};

/** Whether the channel is a video file (200) or a playlist (204), which the player asks before it starts. */
export const HEAD: RequestHandler = async ({ url }) => {
	// A look that takes long must not hold the player up: a playlist then, and the look ends behind it.
	const link = await Promise.race([file(channelOf(url)).catch(() => null), new Promise<null>((late) => setTimeout(() => late(null), 3500).unref?.())]);
	return new Response(null, link ? { status: 200, headers: { ...NOT_KEPT, 'Content-Type': 'video/mp4' } } : { status: 204, headers: NOT_KEPT });
};
