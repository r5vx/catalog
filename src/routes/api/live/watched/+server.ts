import { error, json } from '@sveltejs/kit';
import { forgetLiveWatched, noteLiveWatched, noteReplayWatched } from '$lib/server/db/queries';
import { noteChannelPlayed } from '$lib/server/liveChannelPicks';
import { findReplay } from '$lib/server/replayAnswer';
import type { RequestHandler } from './$types';

/**
 * Something on Live TV started playing:
 * - a channel ({ id, name }): first in Recently watched;
 * - a channel's verdict ({ id, name, ok, league, sport }; ok true: it played a minute, false: it
 *   wouldn't play, or was left within a minute), counted toward one-click channels (liveChannelPicks.ts);
 * - a replay ({ replay, title, poster, sport }): first in Recently watched, and its place shows in
 *   Continue Watching while it's part-way.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	// Taken off Recently watched: { remove: true, id } (a channel), { remove: true, replay }, or { remove: 'all' }.
	if (body?.remove) {
		if (body.remove === 'all') forgetLiveWatched('all');
		else if (typeof body.replay === 'string' && body.replay) forgetLiveWatched({ replay: body.replay });
		else if (Number.isInteger(body.id)) forgetLiveWatched({ channel: body.id });
		else return error(400, 'Which channel or replay?');
		return json({ ok: true });
	}
	if (typeof body?.replay === 'string' && body.replay && typeof body.title === 'string' && body.title) {
		const listed = await findReplay(body.replay);
		noteReplayWatched(body.replay, body.title, listed ?? { poster: typeof body.poster === 'string' ? body.poster : null, sport: body.sport ?? 'other' });
		return json({ ok: true });
	}
	if (!Number.isInteger(body?.id) || body.id <= 0) return error(400, 'Which channel?');
	const channel = { id: Number(body.id), name: String(body.name || `Channel ${body.id}`) };
	if (typeof body.ok === 'boolean') noteChannelPlayed(String(body.league ?? ''), String(body.sport ?? ''), channel, body.ok);
	else noteLiveWatched(channel.id, channel.name);
	return json({ ok: true });
};
